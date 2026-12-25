"""Actual final-schema writer races, only called by guarded owned-DB harness."""
import json


def verify_durable_writer_concurrency(sql, service, verify, uid, Session, wait_for_block):
    actor, other = uid(), uid()
    projects, leads, sessions = [], [], []
    cutoff = "'2001-01-01T00:00:00Z'"
    batch = f"SELECT public.cleanup_expired_project_leads({cutoff},100);"

    def new_case(expired=False):
        p, l, gen = uid(), uid(), uid()
        projects.append(p)
        leads.append(l)
        created = f"{cutoff}::timestamptz-interval '1 day'" if expired else "now()"
        sql(f"INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) "
            f"VALUES('{l}',{created},'Synthetic','fixture@example.test','Test only','company_website'); "
            f"INSERT INTO public.projects(id,lead_id,status) VALUES('{p}','{l}','new'); "
            f"INSERT INTO eventnexus_billing_private.quote_read_admission VALUES('{p}','{l}','{gen}','open');")
        return p, l, gen

    def mint(c, who=actor, expected=0):
        p, l, _ = c
        return f"SELECT public.mint_project_quote_draft_intent('{who}','{p}','{l}',{expected});"

    def save(c, token, who=actor, expected=0):
        p, l, _ = c
        return f"SELECT public.save_fenced_project_quote_draft('{who}','{p}','{l}','{token}',{expected},12345,'Synthetic scope');"

    def token_for(c, expected=0):
        r = service(mint(c, expected=expected))
        verify(r["kind"], "minted")
        return r["token"]

    def pending(c, token):
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_write_pending WHERE project_id='{c[0]}' AND token='{token}';"), "1")
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE id='{token}';"), "0")

    def saved(c, token):
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts d "
                   f"JOIN eventnexus_billing_private.quote_read_attestation a ON a.draft_id=d.id "
                   f"WHERE d.id='{token}' AND d.project_id='{c[0]}' AND d.lead_id='{c[1]}' "
                   f"AND a.generation='{c[2]}' AND a.disposition='unknown' AND a.intent_expires_at IS NOT NULL;"), "1")
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_write_pending WHERE project_id='{c[0]}';"), "0")

    def blocked(holder, waiter, command, expected):
        marker = waiter.send(command)
        wait_for_block(waiter, holder)
        holder.commit()
        verify(json.loads(waiter.receive(marker)), expected)
        waiter.commit()

    try:
        verify(sql("SELECT (SELECT count(*) FROM public.project_leads)=0 "
                   "AND (SELECT count(*) FROM public.projects)=0 "
                   "AND (SELECT count(*) FROM eventnexus_billing_private.quote_write_pending)=0 "
                   "AND (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts)=0 "
                   "AND EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND NOT enabled);"), "t")
        # Fixture owner only simulates the not-yet-defined activation/authorizer.
        sql(f"INSERT INTO auth.users(id,email) VALUES('{actor}','fixture-{actor}@example.test'),('{other}','fixture-{other}@example.test'); "
            f"INSERT INTO public.profiles(id,role) VALUES('{actor}','admin'),('{other}','admin'); "
            "UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true; "
            "UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true;")
        holder = Session()
        sessions.append(holder)
        waiter = Session()
        sessions.append(waiter)

        c = new_case()
        holder.begin(as_service=True)
        minted = json.loads(holder.execute(mint(c)))
        verify(minted["kind"], "minted")
        waiter.begin(as_service=True)
        blocked(holder, waiter, mint(c, other), {"kind":"busy"})
        verify(service(mint(c)), minted)
        pending(c, minted["token"])
        print("PASS durable mint-first: actual wait, one pending server intent, competing actor busy")

        # Concurrent exact save of the same server-selected token is replay,
        # not a second version. It is still unknown and unreadable.
        c = new_case()
        t = token_for(c)
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(save(c,t))), {"kind":"saved","version":1})
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"saved","version":1})
        saved(c,t)
        verify(service(f"SELECT public.read_project_quote_drafts('{actor}','{c[0]}','{c[1]}');"), {"kind":"unavailable"})
        print("PASS durable save-first: actual wait, exact replay, one unknown immutable draft")

        # Writer holds both project and lead while saving; cleanup skips that
        # row, proceeds on unrelated expiry, and later reports quote-held.
        c = new_case(expired=True)
        t = token_for(c)
        unrelated = uid()
        leads.append(unrelated)
        sql(f"INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) "
            f"VALUES('{unrelated}',{cutoff}::timestamptz-interval '1 day','Synthetic','fixture@example.test','Test only','company_website');")
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(save(c,t))), {"kind":"saved","version":1})
        verify(service(batch), {"deleted":1,"remainingEligible":1,"quoteLinked":0})
        holder.commit()
        saved(c,t)
        verify(service(batch), {"deleted":0,"remainingEligible":0,"quoteLinked":1})
        print("PASS durable writer-first cleanup: busy lead deferred, unrelated expiry, committed draft held")

        # Cleanup commits a pending-only inquiry deletion; waiting capability
        # cannot resurrect the lead or draft after its FK cascade.
        c = new_case(expired=True)
        t = token_for(c)
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(batch)), {"deleted":1,"remainingEligible":0,"quoteLinked":1})
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"stale"})
        verify(sql(f"SELECT NOT EXISTS(SELECT 1 FROM public.project_leads WHERE id='{c[1]}') "
                   f"AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_pending WHERE token='{t}') "
                   f"AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.project_quote_drafts WHERE id='{t}');"), "t")
        print("PASS durable cleanup-first: actual wait, pending-only cascade, no resurrection")

        c = new_case()
        t = token_for(c)
        holder.begin()
        holder.execute(f"UPDATE public.profiles SET role='user' WHERE id='{actor}';")
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"forbidden"})
        pending(c,t)
        sql(f"UPDATE public.profiles SET role='admin' WHERE id='{actor}';")
        print("PASS durable actor revoke-first: actual wait, no save")

        c = new_case()
        t = token_for(c)
        holder.begin()
        holder.execute("UPDATE eventnexus_billing_private.quote_write_activation SET enabled=false;")
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"unavailable"})
        pending(c,t)
        sql("UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true;")
        print("PASS durable gate disable-first: actual wait, no save")

        c = new_case()
        t = token_for(c)
        holder.begin()
        holder.execute(f"UPDATE eventnexus_billing_private.quote_read_admission SET generation=gen_random_uuid() WHERE project_id='{c[0]}';")
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"stale"})
        pending(c,t)
        replacement = token_for(c)
        verify(replacement != t, True)
        verify(service(save(c,t)), {"kind":"stale"})
        print("PASS durable generation rotate-first: actual wait, stale pending intent replaced without resurrection")

        c = new_case()
        t = token_for(c)
        holder.begin()
        holder.execute(f"UPDATE eventnexus_billing_private.quote_read_admission SET state='restricted' WHERE project_id='{c[0]}';")
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"unavailable"})
        pending(c,t)
        print("PASS durable restriction-first: actual wait, pending intent retained but not usable")

        c = new_case()
        t = token_for(c)
        reassociated = uid()
        leads.append(reassociated)
        sql(f"INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) "
            f"VALUES('{reassociated}','Synthetic reassociation','fixture@example.test','Test only','company_website');")
        holder.begin()
        holder.execute(f"UPDATE public.projects SET lead_id='{reassociated}' WHERE id='{c[0]}';")
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t), {"kind":"stale"})
        pending(c,t)
        verify(sql(f"SELECT count(*) FROM public.project_leads WHERE id IN('{reassociated}','{c[1]}');"), "2")
        print("PASS durable reassociation-first: actual wait, neither old nor new lead lost")

        c = new_case()
        first = token_for(c)
        verify(service(save(c,first)), {"kind":"saved","version":1})
        sql(f"UPDATE eventnexus_billing_private.quote_read_attestation SET disposition='internal_unissued_unaccepted' WHERE draft_id='{first}';")
        t = token_for(c,expected=1)
        holder.begin()
        holder.execute(f"UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason='legal_claim',review_due_at=now()-interval '1 day' WHERE draft_id='{first}';")
        waiter.begin(as_service=True)
        blocked(holder, waiter, save(c,t,expected=1), {"kind":"held"})
        pending(c,t)
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id='{c[0]}';"), "1")
        print("PASS durable hold-first: actual attestation lock wait, overdue hold denies new version")
    finally:
        for session in reversed(sessions):
            session.close()
        # The parent runner owns this unique disposable DB. Restore only fixture
        # rows and switches before running unchanged historical proof races.
        project_ids = ",".join(f"'{p}'" for p in projects)
        lead_ids = ",".join(f"'{l}'" for l in leads)
        sql("UPDATE eventnexus_billing_private.quote_write_activation SET enabled=false; "
            "UPDATE eventnexus_billing_private.quote_read_activation SET enabled=false; "
            + (f"DELETE FROM eventnexus_billing_private.project_quote_drafts WHERE project_id IN({project_ids}); "
               f"DELETE FROM public.projects WHERE id IN({project_ids}); " if projects else "")
            + (f"DELETE FROM public.project_leads WHERE id IN({lead_ids}); " if leads else "")
            + f"DELETE FROM auth.users WHERE id IN('{actor}','{other}');")
        verify(sql("SELECT (SELECT count(*) FROM public.projects)=0 "
                   "AND (SELECT count(*) FROM public.project_leads)=0 "
                   "AND (SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts)=0 "
                   "AND (SELECT count(*) FROM eventnexus_billing_private.quote_read_attestation)=0 "
                   "AND (SELECT count(*) FROM eventnexus_billing_private.quote_read_admission)=0 "
                   "AND (SELECT count(*) FROM eventnexus_billing_private.quote_write_pending)=0 "
                   "AND EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_read_activation WHERE singleton AND NOT enabled) "
                   "AND EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_write_activation WHERE singleton AND NOT enabled);"), "t")
