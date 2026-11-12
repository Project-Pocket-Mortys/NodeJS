<?php
declare(strict_types=1);

// REPLACE WITH:
require __DIR__ . "/auth.php";

// ---------------------------------------------------------------
// LOGOUT
// ---------------------------------------------------------------
if (isset($_GET['logout'])) {
  $token = $_SESSION["token"] ?? ($_COOKIE[$COOKIE_NAME] ?? null);

  if ($token) {
    $hash = token_hash($token);
    $stmt = $pdo->prepare("DELETE FROM user_sessions WHERE token_hash = ?");
    $stmt->execute([$hash]);
  }

  clear_remember_cookie();

  $_SESSION = [];
  if (ini_get("session.use_cookies")) {
    $params = session_get_cookie_params();
    setcookie(session_name(), "", time() - 42000,
      $params["path"], $params["domain"], $params["secure"], $params["httponly"]);
  }
  session_destroy();

  header("Location: /");
  exit;
}

// Active session?
if (!empty($_SESSION['user']['id'])) {
require 'logged_in.php';
exit;
}

// No session, but a valid remember-me cookie?
$rememberToken = $_COOKIE[$COOKIE_NAME] ?? '';
if ($rememberToken !== '') {
  $stmt = $pdo->prepare("
    SELECT u.id, u.discord_email
    FROM user_sessions s
    JOIN registered_users u ON u.id = s.user_id
    WHERE s.token_hash = ?
      AND s.expires_at > NOW()
    LIMIT 1
  ");
  $stmt->execute([token_hash($rememberToken)]);
  $row = $stmt->fetch();

  if ($row) {
    $_SESSION['user'] = [
      'id'            => (int)$row['id'],
      'discord_email' => $row['discord_email'],
    ];
    $_SESSION['token'] = $rememberToken;
    header("Location: /");
    exit;
  }

  clear_remember_cookie(); // stale or expired token
}

// ---------------------------------------------------------------
// Build the Discord OAuth2 URL with a CSRF state token
// ---------------------------------------------------------------
if (empty($_SESSION['oauth_state'])) {
    $_SESSION['oauth_state'] = bin2hex(random_bytes(16));
}
$state = $_SESSION['oauth_state'];

$discordUrl = 'https://discord.com/api/oauth2/authorize?' . http_build_query([
  'client_id'     => 'client_id',
  'redirect_uri'  => 'https://dashboard.bps-pmnet.com/discord-callback.php',
  'response_type' => 'code',
  'scope'         => 'identify email',
  'state'         => $state,
  'prompt'        => 'consent',
]);

// Surface any error passed back from the callback
$loginError = $_SESSION['login_error'] ?? null;
unset($_SESSION['login_error']);
?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="color-scheme" content="light dark" />
  <title>Dashboard</title>

  <style>
    :root{
  /* Keep your original spacing system — only change colors */
  --bg: #04070d;
  --card: rgba(8, 14, 20, 0.75);
  --card-border: rgba(120, 255, 80, 0.22);
  --text: rgba(235, 255, 245, 0.96);
  --muted: rgba(235, 255, 245, 0.68);
  --shadow: 0 22px 60px rgba(0,0,0,0.55);

  /* Map portal colors into the SAME variable names your layout uses */
  --primary: #38ff6a;     /* portal green */
  --primary-2: #2ee8ff;   /* lab cyan */

  --field: rgba(255,255,255,0.06);
  --field-border: rgba(183,255,60,0.22);
  --field-focus: rgba(56,255,106,0.28);

  --radius: 18px;

  --discord: #5865F2;
  --discord-hover: #4752c4;

  --font: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, "Apple Color Emoji","Segoe UI Emoji";
}

/* Optional: light mode portal version (keeps your structure) */
@media (prefers-color-scheme: light) {
  :root{
    --bg: #f4fff8;
    --card: rgba(255,255,255,0.90);
    --card-border: rgba(30,80,45,0.14);
    --text: rgba(10,20,40,0.92);
    --muted: rgba(10,20,40,0.62);
    --shadow: 0 22px 60px rgba(12,18,30,0.12);

    --field: rgba(10,20,40,0.04);
    --field-border: rgba(30,80,45,0.18);
    --field-focus: rgba(56,255,106,0.18);
  }
}

*{ box-sizing:border-box; }
html,body{ height:100%; }

body{
  margin:0;
  font-family: var(--font);
  color: var(--text);

      background-color: #0d1b15;
      background-image: url('/images/bk2.jpg');
      background-repeat: no-repeat;
      background-position: center center;
      background-size: cover;
      background-attachment: fixed;
      -webkit-font-smoothing: antialiased;

  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

.center-wrap{
  min-height: 100svh;
  display:flex;
  align-items:center;
  justify-content:center;
  padding: 24px;
}

.card{
  width: 100%;
  max-width: 420px;
  border-radius: var(--radius);
  border: 1px solid var(--card-border);
  background: var(--card);
  box-shadow: var(--shadow);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  padding: calc(20px + env(safe-area-inset-top)) 20px calc(20px + env(safe-area-inset-bottom));
}
@media (min-width: 520px){
  .card{ padding: 26px; }
}

.card h2{
  margin: 0 0 20px;
  font-size: 20px;
  letter-spacing: -0.02em;
}

.sub{
  margin: 0 0 18px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.45;
}

.link{
  color: var(--muted);
  text-decoration:none;
  font-size: 13px;
}
.link:hover{ color: var(--text); text-decoration: underline; }

.btn{
  border: 0;
  border-radius: 14px;
  padding: 13px 14px;
  cursor:pointer;
  font-weight: 650;
  font-size: 14px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap: 10px;
  transition: transform .06s ease, filter .15s ease, opacity .15s ease;
  user-select:none;
  width:100%;
  text-decoration:none;
}
.btn:active{ transform: translateY(1px); }
.btn[disabled]{ opacity:0.65; cursor:not-allowed; }

.btn-discord{
  background: var(--discord);
  color: #ffffff;
  box-shadow: 0 14px 35px rgba(88,101,242,0.28);
}
.btn-discord:hover{ background: var(--discord-hover); }

.error, .ok{
  display:none;
  padding: 12px 12px;
  border-radius: 14px;
  font-size: 13px;
  line-height: 1.35;
  border: 1px solid transparent;
  margin-bottom: 12px;
}
.error{
  background: rgba(255,77,109,0.12);
  border-color: rgba(255,77,109,0.22);
}
.error.show{ display:block; }
.ok{
  background: rgba(43,213,118,0.10);
  border-color: rgba(43,213,118,0.22);
}

.footer{
  margin-top: 14px;
  color: var(--muted);
  font-size: 13px;
  text-align:center;
  line-height: 1.5;
}

.spinner{
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid rgba(255,255,255,0.55);
  border-top-color: rgba(255,255,255,0.0);
  animation: spin 0.8s linear infinite;
  display:none;
}
.loading .spinner{ display:inline-block; }

@keyframes spin { to { transform: rotate(360deg); } }

  </style>
</head>

<body>
  <main class="center-wrap">
    <section class="card" aria-label="Sign in">
      <h2 align='center'>Portal Login</h2>

      <?php if ($loginError): ?>
        <div class="error show" role="alert"><?= htmlspecialchars($loginError, ENT_QUOTES, 'UTF-8') ?></div>
      <?php else: ?>
        <div id="msgError" class="error" role="alert"></div>
      <?php endif; ?>

      <a class="btn btn-discord" id="btnDiscord" href="<?= htmlspecialchars($discordUrl, ENT_QUOTES, 'UTF-8') ?>">
        <span class="spinner" aria-hidden="true"></span>
        <svg width="20" height="20" viewBox="0 0 71 55" aria-hidden="true" fill="currentColor">
          <path d="M60.1 4.9A58.5 58.5 0 0 0 45.7.5a.2.2 0 0 0-.2.1c-.6 1.1-1.3 2.6-1.8 3.7a54 54 0 0 0-16.2 0c-.5-1.2-1.2-2.6-1.9-3.7a.2.2 0 0 0-.2-.1c-5 .9-9.9 2.4-14.4 4.4a.2.2 0 0 0-.1.1C1.6 18.7-1 32.1.3 45.4a.2.2 0 0 0 .1.2 58.9 58.9 0 0 0 17.7 8.9.2.2 0 0 0 .2-.1c1.4-1.9 2.6-3.9 3.6-6a.2.2 0 0 0-.1-.3 38.8 38.8 0 0 1-5.5-2.6.2.2 0 0 1 0-.4l1.1-.9a.2.2 0 0 1 .2 0 42 42 0 0 0 35.6 0 .2.2 0 0 1 .2 0l1.1.9a.2.2 0 0 1 0 .4 36.4 36.4 0 0 1-5.5 2.6.2.2 0 0 0-.1.3c1 2.1 2.2 4.1 3.6 6a.2.2 0 0 0 .2.1 58.7 58.7 0 0 0 17.8-8.9.2.2 0 0 0 .1-.2c1.5-15.3-2.6-28.6-10.9-40.4a.2.2 0 0 0-.1-.1zM23.7 37.3c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.3 6.4 7.2 0 4-2.8 7.2-6.4 7.2zm23.6 0c-3.5 0-6.4-3.2-6.4-7.2s2.8-7.2 6.4-7.2c3.6 0 6.5 3.3 6.4 7.2 0 4-2.8 7.2-6.4 7.2z"/>
        </svg>
        <span class="btn-text">Continue with Discord</span>
      </a>
    </section>
  </main>

  <script>
    // Show the spinner while Discord's page loads
    document.getElementById("btnDiscord").addEventListener("click", function(){
      this.classList.add("loading");
      this.querySelector(".btn-text").textContent = "Redirecting…";
    });
  </script>
</body>
</html>