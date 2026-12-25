"""Historical #114 actual concurrency, only invoked by the guarded DB runner."""
import json


def verify_historical_lead_cleanup(sql, Session, wait_for_block, verify, new_id):
    CUTOFF = "'2001-01-01T00:00:00Z'"
    BATCH = f"SELECT public.cleanup_expired_project_leads({CUTOFF},100);"

    def batch():
        return json.loads(sql("SET ROLE service_role; " + BATCH))

    def insert_lead(lead, project=None):
        sql(
            "INSERT INTO public.project_leads"
            "(id,created_at,full_name,email,idea_description,project_type)"
            f" VALUES ('{lead}',{CUTOFF}::timestamptz-interval '1 day',"
            "'Synthetic','fixture@example.test','Test only','company_website');"
            + (f"INSERT INTO public.projects(id,lead_id,status) VALUES"
               f"('{project}','{lead}','new');" if project else "")
        )


    def quote(project, lead, intent):
        return (
            "SELECT public.record_project_quote_draft("
            f"'{project}','{lead}','{intent}','{ADMIN}',0,12345,'Synthetic scope');"
        )


    ADMIN = new_id()
    lead_a, lead_b, lead_c, lead_d, lead_e = [new_id() for _ in range(5)]
    project_a, project_b, project_c, project_d = [new_id() for _ in range(4)]
    intent_a, intent_c = new_id(), new_id()
    sessions = []

    # No cleanup against any pre-existing expired data.
    verify(sql(f"SELECT count(*) FROM public.project_leads WHERE created_at < {CUTOFF};"), "0")
    try:
        sql(f"INSERT INTO auth.users(id,email) VALUES('{ADMIN}','{ADMIN}@example.test');"
            f"INSERT INTO public.profiles(id,role) VALUES('{ADMIN}','admin');")
        insert_lead(lead_a, project_a)
        insert_lead(lead_b, project_b)

        writer = Session()
        sessions.append(writer)
        writer.execute("BEGIN; SET LOCAL ROLE service_role; SET LOCAL lock_timeout='10s';")
        verify(json.loads(writer.execute(quote(project_a, lead_a, intent_a)))["kind"], "saved")
        # Quote created but not committed: busy project/lead must be skipped while
        # unrelated expiry progresses. Counts show the busy row is not complete.
        verify(batch(), {"deleted": 1, "remainingEligible": 1, "quoteLinked": 0})
        writer.execute("COMMIT;")
        verify(batch(), {"deleted": 0, "remainingEligible": 0, "quoteLinked": 1})
        verify(json.loads(sql("SET ROLE service_role; " + quote(project_a, lead_a, intent_a))),
               {"kind": "saved", "id": intent_a, "version": 1})
        print("PASS writer-first: unrelated expiry, preserved quote and exact replay")

        insert_lead(lead_c, project_c)
        cleaner = Session()
        sessions.append(cleaner)
        cleaner.execute("BEGIN; SET LOCAL ROLE service_role;")
        verify(json.loads(cleaner.execute(BATCH)),
               {"deleted": 1, "remainingEligible": 0, "quoteLinked": 1})
        writer.execute("BEGIN; SET LOCAL ROLE service_role; SET LOCAL lock_timeout='10s';")
        marker = writer.send(quote(project_c, lead_c, intent_c))
        wait_for_block(writer, cleaner)
        cleaner.execute("COMMIT;")
        verify(json.loads(writer.receive(marker))["kind"], "stale")
        writer.execute("COMMIT;")
        verify(sql("SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts"
                   f" WHERE id='{intent_c}';"), "0")
        print("PASS cleanup-first: blocked writer resumes as stale, no lost draft")

        insert_lead(lead_d)
        insert_lead(lead_e)
        writer.execute("BEGIN; SET LOCAL ROLE service_role;")
        writer.execute(f"INSERT INTO public.projects(id,lead_id,status)"
                       f" VALUES('{project_d}','{lead_d}','new');")
        # No project visible yet, but the new FK holds a key-share lead lock.
        # SKIP LOCKED must defer that lead without blocking unrelated expiry.
        verify(batch(), {"deleted": 1, "remainingEligible": 1, "quoteLinked": 1})
        writer.execute("COMMIT;")
        verify(batch(), {"deleted": 1, "remainingEligible": 0, "quoteLinked": 1})
        verify(sql(f"SELECT lead_id IS NULL FROM public.projects WHERE id='{project_d}';"), "t")
        print("PASS concurrent project creation: FK lock defers lead, later cleanup detaches project")
    finally:
        for session in sessions:
            session.close()
        # Test owner-only removal of precisely the disposable UUIDs; never a
        # predicate based on age or shared email, and never an issued record.
        project_ids = ",".join(f"'{p}'" for p in (project_a, project_b, project_c, project_d))
        lead_ids = ",".join(f"'{p}'" for p in (lead_a, lead_b, lead_c, lead_d, lead_e))
        sql("DELETE FROM eventnexus_billing_private.project_quote_drafts "
            f"WHERE id IN ('{intent_a}','{intent_c}');"
            f"DELETE FROM public.projects WHERE id IN ({project_ids});"
            f"DELETE FROM public.project_leads WHERE id IN ({lead_ids});"
            f"DELETE FROM auth.users WHERE id='{ADMIN}';")
