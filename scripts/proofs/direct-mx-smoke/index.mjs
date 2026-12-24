import { DurableObject } from 'cloudflare:workers';
import {
  classify,
  configuration,
  readBounded,
  windowOpen,
} from './decision.mjs';

// Private, single-use proof store. No auth, app, mail-send, or other bindings.
// The route and direct MX provenance must be verified outside the Worker.
const OUTCOMES = new Set([
  'provider_domain_candidate',
  'authentication_unavailable',
]);
const response = (status) => new Response(null, { status });

export class SmokeMarker extends DurableObject {
  existing() {
    const sql = this.ctx.storage.sql;
    if (
      !sql
        .exec(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='smoke_marker'"
        )
        .toArray().length
    )
      return [];
    return sql
      .exec('SELECT expires_at FROM smoke_marker WHERE singleton = 1')
      .toArray();
  }

  async alarm() {
    const row = this.existing()[0];
    if (row && Date.now() < row.expires_at) {
      await this.ctx.storage.setAlarm(row.expires_at);
      return;
    }
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const outcome = url.pathname.slice('/record/'.length);
    // Only the private Worker binding can invoke these exact bodyless routes.
    // No arbitrary request body is ever read by the storage object.
    if (
      request.method !== 'POST' ||
      request.body !== null ||
      url.search ||
      url.pathname !== '/record/' + outcome ||
      !OUTCOMES.has(outcome)
    )
      return response(404);
    const config = configuration(this.env);
    if (!windowOpen(config, Date.now())) return response(410);
    if (this.existing().length) return response(409);
    await this.ctx.storage.setAlarm(config.expiry);
    const inserted = this.ctx.storage.transactionSync(() => {
      const now = Date.now();
      if (!windowOpen(config, now)) return false;
      const sql = this.ctx.storage.sql;
      sql.exec(
        "CREATE TABLE IF NOT EXISTS smoke_marker(singleton INTEGER PRIMARY KEY CHECK(singleton=1), outcome TEXT NOT NULL CHECK(outcome IN ('provider_domain_candidate','authentication_unavailable')), mailbox_verified INTEGER NOT NULL CHECK(mailbox_verified=0), recorded_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)"
      );
      return (
        sql
          .exec(
            'INSERT OR IGNORE INTO smoke_marker(singleton,outcome,mailbox_verified,recorded_at,expires_at) VALUES(1,?,0,?,?) RETURNING singleton',
            outcome,
            now,
            config.expiry
          )
          .toArray().length === 1
      );
    });
    return response(inserted ? 201 : 409);
  }
}

export default {
  fetch() {
    return response(404);
  },
  async email(message, env) {
    const reject = () =>
      message.setReject('Isolated smoke message not accepted');
    const config = configuration(env);
    if (
      !windowOpen(config, Date.now()) ||
      message.to !== config.to ||
      message.from !== config.from
    ) {
      reject();
      return;
    }
    let bytes;
    try {
      bytes = await readBounded(message.raw, message.rawSize);
    } catch {
      reject();
      return;
    }
    const outcome = classify(bytes, config);
    if (!OUTCOMES.has(outcome) || !windowOpen(config, Date.now())) {
      reject();
      return;
    }
    const sink = env.SINK.get(env.SINK.idFromName('single-smoke'));
    const result = await sink.fetch('https://smoke.invalid/record/' + outcome, {
      method: 'POST',
    });
    if (result.status === 409 || result.status === 410) {
      reject();
      return;
    }
    // A storage fault must never become a successful SMTP receipt.
    if (result.status !== 201)
      throw new Error('Isolated smoke storage unavailable');
    if (outcome === 'authentication_unavailable') reject();
  },
};
