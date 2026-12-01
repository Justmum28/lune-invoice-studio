# Lune Invoice Studio

A Firebase-hosted twin of Luke's Muse-space Invoice Studio, built the
same way as Lune Stickman Studio: a static front end in `public/`,
Firebase Authentication (Google sign-in), per-user data in Firestore,
and deployment to Firebase Hosting through a manual GitHub Actions
workflow.

## What the app does

- Branded Google sign-in screen (navy and gold, Lune Learning Hub logo).
- Invoice form: auto-incrementing numbers (LLH-0001, LLH-0002, ...),
  issue and due dates, billed-to parent, a learners list (name +
  class/year, one or more), and line items whose description is a
  dropdown of tutoring presets plus a custom option. With 2+ learners,
  each line item is tagged to a learner and the invoice shows a
  subtotal per learner.
- Currency picker: GBP, USD, NGN. Default GBP, default rate 5.00
  (Luke's UK rate is £5/hour).
- Live preview that mirrors the approved Lune Learning Hub invoice
  template, including the payment-details box and the footer with
  WhatsApp, email, Instagram, TikTok and Facebook contacts.
- Download the invoice as a print-quality PNG or an A4 PDF, or send it
  on WhatsApp (native share sheet with the image where supported,
  otherwise a prefilled WhatsApp message plus the downloaded image).
- Payment details are stored per user and prefilled with Luke's:
  Wema Bank, account name "Lune Learning Hub", account number on file,
  no sort code (the sort code line only prints when one is set).
- History tab: every generated invoice is saved under the user's
  account and can be loaded back into the form.

Data model (Firestore):

- `users/{uid}/settings/main` — payment details + next invoice number
- `users/{uid}/invoices/{number}` — one document per invoice

`firestore.rules` restricts every user to their own documents.

## Setup steps still to do (Firebase Console, signed in as Luke)

The code is complete. The Firebase project itself must be created in
the Console, because that needs Luke's signed-in Google account
(lukegodknows@gmail.com). Do NOT upgrade to Blaze and do NOT touch
billing: the Spark plan is enough, and no Cloud Storage is used.

1. Go to https://console.firebase.google.com and click "Add project".
   Name it "Invoice Studio". (Google Analytics can be off.) Note the
   generated project id, e.g. `invoice-studio-1a2b3`.
2. In the new project: Build -> Firestore Database -> "Create
   database" -> Start in production mode. Pick the `nam5` location
   if asked, to match the Stickman Studio project.
3. Build -> Authentication -> "Get started" -> Sign-in method ->
   Google -> Enable, set the support email to Luke's Gmail, Save.
4. Project settings (gear icon) -> General -> "Your apps" -> Web
   (`</>`) -> nickname "Invoice Studio Web" -> Register app. Copy the
   `firebaseConfig` values into `public/firebase-config.js` and into
   `firebase-config.json` in this repo (replacing every
   REPLACE_WITH_... placeholder).
5. In `.github/workflows/deploy.yml`, replace REPLACE_WITH_PROJECT_ID
   (one place, in the deploy command) with the real project id.
6. Service account key for deployments: Project settings -> Service
   accounts -> "Generate new private key" downloads a JSON file.
   (On the Stickman build this download only worked from Luke's own
   PC.) In this GitHub repo: Settings -> Secrets and variables ->
   Actions -> "New repository secret", name `FIREBASE_SERVICE_ACCOUNT`,
   value = the whole JSON file's contents.
7. If the Meta Muse AI GitHub app cannot see this repository, grant
   it: GitHub -> Settings -> Applications -> Meta Muse AI ->
   Repository access -> add `lune-invoice-studio`.
8. Deploy: this repo -> Actions tab -> "Deploy Invoice Studio" ->
   "Run workflow". When it finishes, the app is live at
   `https://<project-id>.web.app`.
9. Verify: open the URL, sign in with Google, confirm the payment
   details show Wema Bank, create a test invoice, download the PNG,
   and confirm the number advances to LLH-0002 for the next invoice.

## Local files

- `public/index.html`, `public/styles.css`, `public/app.js` — the app
- `public/firebase-config.js` — web config (public identifiers)
- `public/logo.js` — Luke's real logo, embedded as a data URI
- `firebase.json`, `firestore.rules`, `firestore.indexes.json`
- `.github/workflows/deploy.yml` — manual deploy workflow
