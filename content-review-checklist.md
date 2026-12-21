# EventNexus Content Review Checklist

Use this before merging a change to public copy, navigation, portfolio entries, forms, or search and sharing metadata. Review the rendered preview for the exact commit, not only the translation source. This checklist complements the [release checklist](release-checklist.md); it is not evidence that a specific release has passed.

## Pages and languages

Review every changed page in all affected languages. For shared copy or layout, check all five locales: English (`en`), Estonian (`et`), Russian (`ru`), German (`de`), and Finnish (`fi`). For each locale use `/<locale>/`, `/<locale>/services`, `/<locale>/work`, `/<locale>/contact`, and `/<locale>/privacy`. Also check the English homepage at `/` when shared homepage copy changes.

- [ ] Headings, body copy, navigation, footer, buttons, form labels, and feedback use the intended language. Check for English fallback, untranslated keys, placeholder copy, and broken characters.
- [ ] Meaning stays consistent across languages, including timelines, scope, limitations, and what happens after a user clicks. Preserve official names and brand spelling rather than translating them.
- [ ] Titles and headings give visitors the main point and next action without relying on imagery. Check desktop and a narrow mobile viewport (about 390 px), especially with longer German and Russian text.

## Portfolio and factual claims

- [ ] Check each public claim against [the portfolio evidence](proof-points.md) and a current source. Distinguish a live product, a technical example, and a client case study. Verify permission to use client names, quotes, and screenshots.
- [ ] Confirm Krunditark is identified as an EventNexus OÜ product and its homepage and Work cards agree in all five languages. Do not promise building rights, complete restrictions data, or legal certainty.
- [ ] Open every changed external project link. If a link is unavailable or points to a different project, fix the link or describe the evidence without presenting it as live. Do not use real client details in screenshots or examples.

## Navigation, buttons and forms

- [ ] Follow the primary project-request button from Home, Services, and Work. Verify the destination matches the label, preserves the selected language, and lands on the correct section. Check the language switcher, footer, Privacy link, and keyboard focus.
- [ ] Check both the project request and contact-only flows with synthetic data on local or preview. Verify labels, required fields, validation errors, success and failure messages, and that inputs are retained when submission fails. Confirm the success wording does not promise a response or immediate delivery that the system cannot guarantee.
- [ ] Make sure the consent text matches what the site actually does; optional analytics must respect the visitor's choice. Do not submit a real production lead or send a live test email as part of this checklist without separate approval.

## Search and sharing preview

- [ ] Check the actual HTML title, description, and page language for each changed indexable route. Titles and descriptions should describe the specific page and match the rendered language.
- [ ] Check redirects, canonical targets, locale alternates, and entries in [the sitemap](public/sitemap.txt) where applicable. When editing indexing behavior, verify that public pages intended for discovery are crawlable and protected admin paths are not listed or accidentally indexed.
- [ ] For pages intended to be shared, inspect the title, description, and image in a link preview. Verify that metadata uses a public HTTPS image with the right crop and no private data. If a required tag or image is missing, record it as a finding rather than marking it passed.

## Record the review

Record the commit or preview, date, pages and locales checked, and each finding in the PR. Include the expected and actual result, link or sanitized screenshot, and whether it blocks merge. Use **Pass**, **Fix before merge**, or **Not applicable** with a reason. Keep a required check open if it was not run.

Use the existing smoke, portfolio, mobile navigation, accessibility, and lead-form tests in [the tests directory](tests/) for automated evidence. They supplement editorial review; green CI does not verify translation accuracy or portfolio claims.
