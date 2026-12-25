"""Actual owner working-lane races in guarded disposable DB only."""
import json


def verify_working_lane_concurrency(sql, service, verify, uid, Session, wait_for_block):
    owner, ordinary = uid(), uid()
    projects, leads, sessions = [], [], []

    def fixture(expired=False):
        p, l = uid(), uid()
        projects.append(p)
        leads.append(l)
        created = "'2000-01-01'" if expired else "now()"
        sql(f"INSERT INTO public.project_leads(id,created_at,full_name,email,idea_description,project_type) VALUES('{l}',{created},'Synthetic','fixture@example.test','Test only','company_website'); "
            f"INSERT INTO public.projects(id,lead_id,status) VALUES('{p}','{l}','new');")
        r = service(f"SELECT public.read_working_quote('{owner}','{p}','{l}');")
        verify(r["kind"], "eligible")
        return p, l, r["admissionBinding"]

    def admit(c):
        return f"SELECT public.admit_working_quote('{owner}','{c[0]}','{c[1]}','{c[2]}');"

    def mint(c, expected=0):
        return f"SELECT public.mint_working_quote_intent('{owner}','{c[0]}','{c[1]}',{expected});"

    def save(c,token,expected=0):
        return f"SELECT public.save_working_quote_draft('{owner}','{c[0]}','{c[1]}','{token}',{expected},12345,'Synthetic working scope');"

    def review(c):
        return service(f"SELECT public.read_working_quote('{owner}','{c[0]}','{c[1]}');")["reviewBinding"]

    def confirm(c,binding,version=1):
        return f"SELECT public.confirm_working_quote_draft('{owner}','{c[0]}','{c[1]}',{version},'{binding}');"

    def prepared():
        c=fixture()
        verify(service(admit(c)),{"kind":"admitted"})
        t=service(mint(c))["token"]
        verify(service(save(c,t)),{"kind":"saved","version":1})
        return c,t,review(c)

    def wait(holder,waiter,command,expected=None):
        marker=waiter.send(command)
        wait_for_block(waiter,holder)
        holder.commit()
        result=json.loads(waiter.receive(marker))
        if expected is not None:
            verify(result,expected)
        waiter.commit()
        return result

    try:
        verify(sql("SELECT NOT EXISTS(SELECT 1 FROM public.projects) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_origins) AND EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_activation WHERE singleton AND NOT enabled);"),"t")
        sql(f"INSERT INTO auth.users(id,email) VALUES('{owner}','owner-{owner}@example.test'),('{ordinary}','admin-{ordinary}@example.test'); "
            f"INSERT INTO public.profiles(id,role) VALUES('{owner}','admin'),('{ordinary}','admin'); "
            f"UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true,actor_id='{owner}'; "
            "UPDATE eventnexus_billing_private.quote_read_activation SET enabled=true; UPDATE eventnexus_billing_private.quote_write_activation SET enabled=true; UPDATE eventnexus_billing_private.quote_working_activation SET enabled=true;")
        holder=Session()
        sessions.append(holder)
        waiter=Session()
        sessions.append(waiter)

        c=fixture()
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(admit(c))),{"kind":"admitted"})
        waiter.begin(as_service=True)
        wait(holder,waiter,admit(c),{"kind":"admitted"})
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_working_admissions WHERE project_id='{c[0]}';"),"1")
        print("PASS working admission-first actual wait: exact replay one admission")

        c=fixture()
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(admit(c))),{"kind":"admitted"})
        waiter.begin(as_service=True)
        wait(holder,waiter,f"SELECT public.mint_project_quote_draft_intent('{ordinary}','{c[0]}','{c[1]}',0);",{"kind":"unavailable"})
        print("PASS working admission-first actual wait: old ordinary writer cannot bypass lane")

        t=service(mint(c))["token"]
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(save(c,t))),{"kind":"saved","version":1})
        waiter.begin(as_service=True)
        wait(holder,waiter,save(c,t),{"kind":"saved","version":1})
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_working_origins WHERE draft_id='{t}';"),"1")
        b=review(c)
        holder.begin(as_service=True)
        verify(json.loads(holder.execute(confirm(c,b))),{"kind":"confirmed","version":1})
        waiter.begin(as_service=True)
        r=wait(holder,waiter,mint(c,1))
        verify(r["kind"],"minted")
        verify(service(save(c,r["token"],1)),{"kind":"saved","version":2})
        verify(service(mint(c,2)),{"kind":"held"})
        print("PASS working save/replay and confirmation-first actual waits: one origin per version, new acknowledgement required")

        c,t,b=prepared()
        holder.begin()
        holder.execute(f"UPDATE eventnexus_billing_private.quote_read_attestation SET hold_reason='pending_review',review_due_at=now()-interval '1 day' WHERE draft_id='{t}';")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c,b),{"kind":"unavailable"})
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_owner_confirmations WHERE draft_id='{t}';"),"0")
        print("PASS working hold-first actual wait: no confirmation")

        # Owner authority disable is a separate exact epoch fence.
        c,t,b=prepared()
        holder.begin()
        holder.execute("UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=false;")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c,b),{"kind":"forbidden"})
        sql("UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=true;")
        verify(service(confirm(c,b)),{"kind":"unavailable"})
        print("PASS working owner disable-first actual wait: old epoch cannot reopen")

        c,t,b=prepared()
        holder.begin()
        holder.execute(f"UPDATE public.profiles SET role='user' WHERE id='{owner}';")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c,b),{"kind":"forbidden"})
        sql(f"UPDATE public.profiles SET role='admin' WHERE id='{owner}';")
        print("PASS working role revoke-first actual wait")

        c,t,b=prepared()
        other=uid()
        leads.append(other)
        sql(f"INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) VALUES('{other}','Synthetic other','fixture@example.test','Test only','company_website');")
        holder.begin()
        holder.execute(f"UPDATE public.projects SET lead_id='{other}' WHERE id='{c[0]}';")
        waiter.begin(as_service=True)
        wait(holder,waiter,confirm(c,b),{"kind":"stale"})
        verify(sql(f"SELECT count(*) FROM public.project_leads WHERE id IN('{c[1]}','{other}');"),"2")
        print("PASS working reassociation-first actual wait: both leads and original version preserved")

        c=fixture(expired=True)
        verify(service(admit(c)),{"kind":"admitted"})
        pending=service(mint(c))["token"]
        holder.begin(as_service=True)
        result=json.loads(holder.execute("SELECT public.cleanup_expired_project_leads('2001-01-01',100);"))
        verify(result["deleted"],1)
        waiter.begin(as_service=True)
        wait(holder,waiter,save(c,pending),{"kind":"stale"})
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_working_admissions WHERE project_id='{c[0]}';"),"0")
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.quote_write_pending WHERE token='{pending}';"),"0")
        verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE id='{pending}';"),"0")
        print("PASS working cleanup-first actual wait: pending-only admission cascade, no resurrection")
    finally:
        for c in reversed(sessions):
            c.close()
        if projects:
            plist=",".join(f"'{p}'" for p in projects)
            sql(f"DELETE FROM eventnexus_billing_private.project_quote_drafts WHERE project_id IN({plist}); DELETE FROM public.projects WHERE id IN({plist});")
        if leads:
            llist=",".join(f"'{l}'" for l in leads)
            sql(f"DELETE FROM public.project_leads WHERE id IN({llist});")
        sql("UPDATE eventnexus_billing_private.quote_working_activation SET enabled=false; UPDATE eventnexus_billing_private.quote_owner_authority SET enabled=false,actor_id=NULL; UPDATE eventnexus_billing_private.quote_read_activation SET enabled=false; UPDATE eventnexus_billing_private.quote_write_activation SET enabled=false; "
            f"DELETE FROM auth.users WHERE id IN('{owner}','{ordinary}');")
        verify(sql("SELECT NOT EXISTS(SELECT 1 FROM public.projects) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_admissions) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_working_origins) AND NOT EXISTS(SELECT 1 FROM eventnexus_billing_private.quote_owner_confirmations);"),"t")
