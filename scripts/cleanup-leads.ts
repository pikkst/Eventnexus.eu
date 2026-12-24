import { createClient } from '@supabase/supabase-js';
import {
  CLEANUP_BATCH_SIZE,
  cleanupExitCode,
  cleanupLeadBatches,
  retentionCutoff,
} from './lead-cleanup-runner.mjs';

const supabaseUrl = process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

async function cleanupLeads() {
  const cutoff = retentionCutoff(process.env.RETENTION_LEAD_DAYS);
  console.log(`Cleaning up project_leads older than ${cutoff}...`);

  const summary = await cleanupLeadBatches(() =>
    supabase.rpc('cleanup_expired_project_leads', {
      p_cutoff: cutoff,
      p_limit: CLEANUP_BATCH_SIZE,
    })
  );

  // Bound logs to counts and stable outcomes: no lead IDs, scopes, emails,
  // or raw RPC errors. No fallback to the legacy unguarded DELETE.
  if (cleanupExitCode(summary) === 0) {
    console.log('Project leads cleanup completed.', summary);
  } else {
    console.error('Project leads cleanup not complete.', summary);
  }
  process.exitCode = cleanupExitCode(summary);
}

cleanupLeads().catch(() => {
  console.error('Project leads cleanup failed before confirmation.');
  process.exitCode = 1;
});
