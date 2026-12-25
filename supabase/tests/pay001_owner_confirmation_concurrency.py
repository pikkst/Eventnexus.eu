"""Exact owner acknowledgement races in the existing guarded temporary DB."""
import json


def verify_owner_confirmation_concurrency(sql, service, verify, uid, Session, wait_for_block):
    owner, ordinary = uid(), uid()
    projects, leads, sessions = [], [], []

    def fixture():
        p, l, g = uid(), uid(), uid()
        projects.append(p)
        leads.append(l)
        sql(f"INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) VALUES('{l}','Synthetic','fixture@example.test','Test only','company_website'); "
            f"INSERT INTO public.projects(id,lead_id,status) VALUES('{p}','{l}','new'); "
            f"INSERT INTO eventnexus_billing_private.quote_read_admission VALUES('{p}','{l}','{g}','open');")
        token = service(f"SELECT public.mint_project_quote_draft_intent('{owner}','{p}','{l}',0);")["token"]
        verify(service(f"SELECT public.save_fenced_project_quote_draft('{owner}','{p}','{l}','{token}',0,12345,'Synthetic scope');"), {"kind":"saved","version":1})
        r = service(f"SELECT public.read_owner_quote_confirmation('{owner}','{p}','{l}');")
        verify(r["kind"], "pending")
        return p, l, g, token, r["reviewBinding"]

    def confirm(c):
        return f"SELECT public.confirm_owner_quote_draft('{owner}','{c[0]}','{c[1]}',1,'{c[4]}');"

    def audit(c, expected):
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_owner_confirmations WHERE draft_id='{c[3]}';"),str(expected))
        verify(sql(f"SELECT disposition FROM eventnexus_billing_private.quote_read_attestation WHERE draft_id='{c[3]}';"),"unknown")

    def wait(holder, waiter, command, expected):
        marker=waiter.send(command)
        wait_for_block(waiter, holder)
        holder.commit()
        verify(json.loads(waiter.receive(marker)),expected)
        waiter.commit()

    try:
        verify(sql("SELECT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND NOT enabled AND actor_id IS NULL) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations) AND NOT EXISTS(SELECT 1 FROM public.projects);"),"t")
        sql(f"INSERT INTO auth.users(id,email) VALUES('{owner}','owner-{owner}@example.test'),('{ordinary}','admin-{ordinary}@example.test'); "
            f"INSERT INTO public.profiles(id,role) VALUES('{owner}','admin'),('{ordinary}','admin'); "
            "UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true; "
            "UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true; "
            f"UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true,actor_id='{owner}';")
        holder=Session()
        sessions.append(holder)
        waiter=Session()
        sessions.append(waiter)

        c=fixture()
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(confirm(c))),{"kind":"confirmed","version":1})
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c),{"kind":"confirmed","version":1})
        audit(c,1)
        print("PASS owner confirm-first actual wait: exactly one commercial audit, unknown unchanged")

        c=fixture()
        holder.begin()
        holder.execute("UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=false;")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c),{"kind":"forbidden"})
        audit(c,0)
        sql("UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true;")
        verify(service(confirm(c)),{"kind":"stale"})
        print("PASS owner disable-first actual wait: current authority denial and stale re-enable")

        c=fixture()
        holder.begin()
        holder.execute(f"UPDATE public.profiles SET role='user' WHERE id='{owner}';")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c),{"kind":"forbidden"})
        audit(c,0)
        sql(f"UPDATE public.profiles SET role='admin' WHERE id='{owner}';")
        print("PASS owner role revoke-first actual wait: no audit")

        c=fixture()
        holder.begin()
        holder.execute(f"UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason='pending_review',review_due_at=now()-interval '1 day' WHERE draft_id='{c[3]}';")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c),{"kind":"unavailable"})
        audit(c,0)
        print("PASS owner hold-first actual wait: documented hold survives even overdue")

        c=fixture()
        holder.begin()
        holder.execute(f"UPDATE eventnexus_billing_private.quote_read_admission SET generation='{uid()}' WHERE project_id='{c[0]}';")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c),{"kind":"unavailable"})
        audit(c,0)
        print("PASS owner generation rotate-first actual wait: stale admission no confirmation")
    finally:
        for connection in reversed(sessions):
            connection.close()
        if projects:
            plist=",".join(f"'{p}'" for p in projects)
            sql(f"DELETE FROM eventnexus_billing_private.project_quote_drafts WHERE project_id IN({plist}); DELETE FROM public.projects WHERE id IN({plist});")
        if leads:
            llist=",".join(f"'{l}'" for l in leads)
            sql(f"DELETE FROM public.project_leads WHERE id IN({llist});")
        sql("UPDATE eventnexus_billing_private.quote_owner_authority SET actor_id=NULL,enabled=false; "
            "UPDATE eventnexus_billing_private.quote_write_activation SET enabled=false; "
            "UPDATE eventnexus_billing_private.quote_read_activation SET enabled=false; "
            f"DELETE FROM auth.users WHERE id IN('{owner}','{ordinary}');")
        verify(sql("SELECT NOT EXISTS(SELECT 1 FROM public.projects) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations) AND EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_authority WHERE singleton AND NOT enabled AND actor_id IS NULL);"),"t")
