# org/: your public documents

Drop documents for a profile under `org/<slug>/` (for the demo: `org/aldergrove/`). They join that profile's `org:<slug>` dataset: a shelter handbook, eligibility rules, program policies, FAQs, translated flyers. Subfolders are fine; this README is skipped.

Supported: `.md`, `.txt`, `.csv`, `.html`, `.pdf`, `.docx`.

Then run `npm run build` and deploy. Each file is extracted, cleaned, chunked and added to the signed `org:<slug>` dataset (cited as `org/<slug>/<filename>`), and the original is served from `/org/<slug>/<filename>` so the citation link opens it.

Everything here is public: its text ships in the signed dataset to every visitor's browser and the file is served publicly. Do not put survivor data, client records or internal notes here, only what the organization is willing to publish.
