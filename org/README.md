# org/ — your documents

Drop documents here that a visitor might ask about: a shelter handbook, eligibility rules, program policies, FAQs, translated flyers. Subfolders are fine. This README is skipped.

Supported: `.md`, `.txt`, `.csv`, `.html`, `.pdf`, `.docx`.

Then run `npm run build` and deploy. Each file joins the widget's corpus, cited as `org/<filename>`, and is copied to `static/org/` so the citation link opens it.

Everything here is public: its text ships in `corpus.json` to every visitor's browser and the file is served from `static/org/`. Do not put survivor data, client records or internal notes here — only what the organization is willing to publish.
