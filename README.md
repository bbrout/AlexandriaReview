# AlexandriaReview
Decentralized Peer Review

Please go to and read The Alexander Review.pdf

=======

<!-- OJS Integration Setup & Verification Workflow (Alexandria Review) -->
<h2 id="ojs-integration-setup">🧩 OJS Integration Setup &amp; Verification Workflow</h2>

<p>
  The <strong>Alexandria Review</strong> platform connects each registered journal to its
  <strong>Open Journal Systems (OJS)</strong> backend through a live API link. This enables
  verification, section retrieval, and (later) publication automation.
</p>

<hr />
<h3 id="server-prereqs">1. Server-Side Prerequisites</h3>

<table>
  <thead>
    <tr>
      <th>Component</th>
      <th>Requirement</th>
      <th>Notes</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Web Server</strong></td>
      <td><code>nginx</code> serving <code>/var/www/journal/</code></td>
      <td>Acts as reverse proxy for OJS requests</td>
    </tr>
    <tr>
      <td><strong>PHP</strong></td>
      <td>Version 8.4+ via FPM (<code>php8.4-fpm.sock</code>)</td>
      <td>Confirm via a temporary probe if needed</td>
    </tr>
    <tr>
      <td><strong>PHP Extensions</strong></td>
      <td><code>bcmath</code>, <code>curl</code>, <code>pdo_mysql</code>, <code>json</code>, <code>mbstring</code>, <code>xml</code>, <code>zip</code>, <code>intl</code></td>
      <td>Verify they are loaded by FPM (e.g., <code>/etc/php/8.4/fpm/conf.d/</code>)</td>
    </tr>
    <tr>
      <td><strong>OJS Config File</strong></td>
      <td><code>/var/www/journal/config.inc.php</code></td>
      <td>
        Must include a valid secret key. Some OJS builds read it from <code>[security]</code>, newer ones from <code>[api]</code>. Set both:<br><br>
        <pre><code>[security]
api_secret_key = "YOUR_LONG_RANDOM_SECRET"
api_key_secret = "YOUR_LONG_RANDOM_SECRET"

[api]
enable = On
require_ssl = On
api_secret_key = "YOUR_LONG_RANDOM_SECRET"
api_key_secret = "YOUR_LONG_RANDOM_SECRET"
</code></pre>
        After editing:
        <pre><code>sudo systemctl restart php8.4-fpm
sudo systemctl reload nginx</code></pre>
      </td>
    </tr>
  </tbody>
</table>


<hr />

<h3 id="ojs-api-key">2. Generating API Keys in OJS</h3>
<ol>
  <li>Log into OJS as a user with appropriate permissions.</li>
  <li>Go to <em>User Profile → API Keys</em>.</li>
  <li>Click <em>Create/Generate API Key</em> (button appears only if the secret is set in <code>config.inc.php</code>).</li>
  <li>Copy the key for use in the Alexandria Review frontend.</li>
</ol>

<p><strong>Quick test:</strong></p>
<pre><code>curl -i -H "Accept: application/json" \
  -H "Authorization: Bearer &lt;YOUR_API_KEY&gt;" \
  "https://journal.example.org/index.php/&lt;context&gt;/api/v1/sections"
</code></pre>

<p>If successful, the response is <code>200</code> JSON with your journal’s section list.</p>

<hr />

<h3 id="frontend-verification">3. Frontend Verification Flow</h3>

<p><strong>File:</strong> <code>src/pages/library/journal/JournalRegistrationPage.jsx</code></p>

<ol>
  <li>Editor clicks <em>Verify &amp; Load Sections</em> on the registration page.</li>
  <li>The frontend POSTs to the backend (<code>/api/journals/verify</code>) with:
    <ul>
      <li>OJS base URL</li>
      <li>Auth method (e.g., Bearer)</li>
      <li>API token</li>
      <li>Optional timeout/version info</li>
    </ul>
  </li>
  <li>The backend requests <code>/api/v1/sections</code> from OJS.</li>
  <li>The page renders <em>exactly</em> the section names &amp; IDs returned by OJS (no hard-coded names, no guessing).</li>
</ol>

<p><strong>Empty state:</strong> If OJS returns zero sections, the UI displays a clear message:
  “No sections found in your OJS journal. Please create at least one section in OJS, then click Verify again.”</p>

<hr />

<h3 id="registration-flow">4. Registration Flow</h3>
<ol>
  <li>After verification, the user fills the required fields (journal name, wallet, OJS details, etc.).</li>
  <li><strong>Register Journal</strong> triggers:
    <ul>
      <li>POST <code>/api/journals</code> (create journal).</li>
      <li>PUT <code>/api/journals/:id/ojs</code> (save OJS config, including selected section IDs).</li>
    </ul>
  </li>
  <li>On failure, the backend rolls back any partial registration so there are no orphaned entries.</li>
</ol>

<hr />

<h3 id="deployment-notes">5. Deployment Notes</h3>

<p><strong>Frontend rebuild:</strong></p>
<pre><code>cd ~/alexandria-review
npm run build
sudo nginx -t && sudo systemctl reload nginx
</code></pre>

<p><strong>Backend (example start):</strong></p>
<pre><code>cd ~/alexandria-review/backend
node server.js   # or your preferred process manager
</code></pre>

<hr />

<h3 id="recommended-location">Recommended Location</h3>
<ul>
  <li><code>doc/OJS_Integration.html</code> (linked from README), or</li>
  <li>Embed this whole block directly in <code>README.md</code> (GitHub renders HTML inline).</li>
</ul>

<p>
  Tip: You can wrap this whole section in <code>&lt;details&gt;</code> for a collapsible
  README block:
</p>

<pre><code>&lt;details&gt;
&lt;summary&gt;OJS Integration Setup &amp; Verification Workflow (click to expand)&lt;/summary&gt;

&lt;!-- paste the entire HTML section here --&gt;

&lt;/details&gt;
</code></pre>
