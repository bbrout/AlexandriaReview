# AlexandriaReview
Decentralized Peer Review

Please go to and read The Alexander Review.pdf

=======

### Journal Integration (OJS) Setup

🧩 OJS Integration Setup & Verification Workflow
Overview

The Alexandria Review platform connects each registered journal to its Open Journal Systems (OJS) backend through a live API link.
This integration allows automatic verification, section retrieval, and (later) publication automation.

<b>1. Server-Side Prerequisites</b>

Component	Requirement	Notes
Web Server	nginx serving /var/www/journal/	Acts as reverse proxy for OJS requests
PHP	Version 8.4+ via FPM (php8.4-fpm.sock)	Confirm via curl -s https://journal.alexandriareview.org/info.php
PHP Extensions	bcmath, curl, pdo_mysql, json, mbstring, xml, zip, intl	Verify all loaded in /etc/php/8.4/fpm/conf.d/
OJS Config File	/var/www/journal/config.inc.php	Must include a valid secret key in [api] section:

[api]
enable = On
require_ssl = On
api_key_secret = "YOUR_LONG_RANDOM_SECRET"

After updating the config:

sudo systemctl restart php8.4-fpm
sudo systemctl reload nginx

<b>2. Generating API Keys in OJS</b>

Log into OJS as the site administrator.

Navigate to User Profile → API Keys.

Click Generate API Key (only available if api_key_secret is set).

Copy the key for use in your Alexandria Review frontend.

Test connectivity with:

curl -i -H "Accept: application/json" \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  "https://journal.alexandriareview.org/index.php/arj/api/v1/sections"


If successful, OJS will return a JSON array of your current journal sections.

<b>3. Frontend Verification Flow</b>

File: src/pages/library/journal/JournalRegistrationPage.jsx

When the editor clicks “Verify & Load Sections”:

The app POSTs to /api/journals/verify on the backend.

The backend calls OJS /api/v1/sections using the provided token.

Section names and IDs are returned exactly as OJS reports them — no defaults or hard-coded values.

If no sections are returned, the UI displays:

“No sections found in your OJS journal. Please create at least one section in OJS, then click Verify again.”

<b>4. Registration Flow</b>

After successful verification, the user fills in all required fields.

The Register Journal button triggers:

Creation of the journal entry in the Alexandria backend (/api/journals).

Verification and OJS configuration save (/api/journals/:id/ojs).

On failure, the backend rolls back any partial registration.

<b>5. Deployment Notes</b>

After modifying OJS integration files:

cd ~/alexandria-review
npm run build
sudo nginx -t && sudo systemctl reload nginx


Restart backend if needed:

cd backend
node run
