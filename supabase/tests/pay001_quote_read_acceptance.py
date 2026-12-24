"""Read-only acceptance inside the existing runner-owned DB; no entry point."""
from pathlib import Path


def verify_quote_read(sql, service, verify, uid, Case, actor):
    sql(Path(__file__).with_name("pay001_quote_read_projection.sql").read_text())
    name = "eventnexus_purge_proof.read_draft_projection(uuid,uuid)"
    verify(sql(f"SELECT has_function_privilege('service_role','{name}','EXECUTE') "
               f"AND NOT has_function_privilege('anon','{name}','EXECUTE') "
               f"AND NOT has_function_privilege('authenticated','{name}','EXECUTE');"), "t")
    c = Case()

    def read(who=actor, project=c.p):
        return service(f"SELECT eventnexus_purge_proof.read_draft_projection('{who}','{project}');")

    verify(read(uid()), {"kind": "forbidden"})
    verify(read(project=uid()), {"kind": "not_found"})
    verify(read()["kind"], "ok")
    for version in range(2, 13):
        token = c.mint(version-1)
        verify(service(c.write(token, version-1))["kind"], "saved")
        verify(read(), {"kind": "unavailable"})  # New, unknown classification.
        sql(f"UPDATE eventnexus_purge_proof.classification SET disposition='internal_unissued_unaccepted' WHERE draft_id='{token}';")
    # Change latest synthetic fixture text, not a production writer path.
    sql(f"UPDATE eventnexus_billing_private.project_quote_drafts SET scope='<script>fixture</script>',total_minor=999999999999 WHERE id='{token}';")
    result = read()
    verify(set(result), {"kind", "history", "hasMore", "latestScope"})
    verify(result["hasMore"], True)
    verify(result["latestScope"], "<script>fixture</script>")
    verify([row["version"] for row in result["history"]], list(range(12, 2, -1)))
    verify(result["history"][0]["totalMinor"], "999999999999")
    for row in result["history"]:
        verify(set(row), {"version", "totalMinor", "recordedAt"})
    # No older scope or identifiers in the transport.
    verify("Synthetic scope" in str(result) or c.l in str(result) or actor in str(result), False)
    # Even outside returned history, any unknown/disclosed/accepted/issued/held
    # row closes the complete read. No selective silent filter.
    for state in ("unknown", "externally_disclosed", "accepted", "issued"):
        sql(f"UPDATE eventnexus_purge_proof.classification SET disposition='{state}' WHERE draft_id='{c.first}';")
        verify(read(), {"kind": "unavailable"})
    sql(f"UPDATE eventnexus_purge_proof.classification SET disposition='internal_unissued_unaccepted',hold_reason='legal_claim',review_due_at=now()-interval '1 day' WHERE draft_id='{c.first}';")
    verify(read(), {"kind": "unavailable"})
    sql(f"DELETE FROM eventnexus_purge_proof.classification WHERE draft_id='{c.first}';")
    verify(read(), {"kind": "unavailable"})
    sql(f"INSERT INTO eventnexus_purge_proof.classification(draft_id,disposition) VALUES('{c.first}','internal_unissued_unaccepted');")
    verify(read()["kind"], "ok")
    sql(f"UPDATE public.profiles SET role='user' WHERE id='{actor}';")
    verify(read(), {"kind": "forbidden"})
    sql(f"UPDATE public.profiles SET role='admin' WHERE id='{actor}';")
    sql(f"UPDATE eventnexus_purge_proof.admission SET state='restricted' WHERE project_id='{c.p}';")
    verify(read(), {"kind": "unavailable"})
    sql(f"UPDATE eventnexus_purge_proof.admission SET state='open',generation=gen_random_uuid() WHERE project_id='{c.p}';")
    verify(read(), {"kind": "unavailable"})
    sql(f"UPDATE eventnexus_purge_proof.admission SET generation='{c.g}' WHERE project_id='{c.p}';")
    verify(read()["kind"], "ok")
    sql(f"DELETE FROM eventnexus_purge_proof.intent WHERE id='{c.first}';")
    verify(read(), {"kind": "unavailable"})
    # An empty open generation is distinct from missing or closed admission.
    empty = Case()
    verify(service(empty.purge())["kind"], "purged")
    verify(read(project=empty.p), {"kind": "unavailable"})
    lead, generation = uid(), uid()
    sql(f"INSERT INTO public.project_leads(id,full_name,email,idea_description,project_type) "
        f"VALUES('{lead}','Empty synthetic','fixture@example.test','Test only','company_website'); "
        f"UPDATE public.projects SET lead_id='{lead}' WHERE id='{empty.p}'; "
        f"UPDATE eventnexus_purge_proof.admission SET state='open',lead_id='{lead}',generation='{generation}' WHERE project_id='{empty.p}';")
    verify(read(project=empty.p), {"kind": "ok", "history": [], "hasMore": False, "latestScope": None})
    # Independent valid project; no cross-project disclosure.
    fresh = Case()
    verify(read(project=fresh.p)["latestScope"], "Synthetic scope")
    sql(f"UPDATE public.projects SET lead_id=NULL WHERE id='{fresh.p}';")
    verify(read(project=fresh.p), {"kind": "unavailable"})
    sql(f"DELETE FROM eventnexus_purge_proof.admission WHERE project_id='{fresh.p}';")
    verify(read(project=fresh.p), {"kind": "unavailable"})
    # Role/project/lead are retained after denied reads; no mutation by projection.
    verify(sql(f"SELECT count(*) FROM eventnexus_billing_private.project_quote_drafts WHERE project_id='{c.p}';"), "12")
    print("PASS coherent quote projection: actor, binding, classification, hold, bounded metadata, unknown generation and no mutation")
