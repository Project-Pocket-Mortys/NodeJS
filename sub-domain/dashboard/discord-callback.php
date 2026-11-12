<?php
declare(strict_types=1);
require __DIR__ . "/auth.php";
error_log("[OAuth debug] SESSION ID: " . session_id());
error_log("[OAuth debug] oauth_state in session: " . var_export($_SESSION['oauth_state'] ?? 'MISSING', true));
error_log("[OAuth debug] All session keys: " . implode(', ', array_keys($_SESSION)));
/**
 * Discord OAuth2 callback.
 * Expects ?code=...&state=... from Discord.
 * On success: creates a session row + remember cookie, redirects to /.
 * On failure: sets $_SESSION['login_error'] and redirects to /.
 */

function fail(string $msg): never {
    $_SESSION['login_error'] = $msg;
    header("Location: /");
    exit;
}

// ---------------------------------------------------------------
// 1. Validate the callback params
// ---------------------------------------------------------------
if (isset($_GET['error'])) {
    fail("Discord sign-in was cancelled.");
}

$code  = isset($_GET['code'])  ? (string)$_GET['code']  : '';
$state = isset($_GET['state']) ? (string)$_GET['state'] : '';

if ($code === '' || $state === '') {
    fail("Invalid sign-in response. Please try again.");
}

// CSRF check — state must match what index.php generated, and is single-use
$expectedState = $_SESSION['oauth_state'] ?? '';
unset($_SESSION['oauth_state']);

if ($expectedState === '' || !hash_equals($expectedState, $state)) {
    fail("Sign-in session expired. Please try again.");
}

// ---------------------------------------------------------------
// 2. Exchange the code for an access token
// ---------------------------------------------------------------
$ch = curl_init('https://discord.com/api/oauth2/token');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 10,
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => http_build_query([
        'client_id'     => 'client_id',
        'client_secret' => 'client_secret',
        'grant_type'    => 'authorization_code',
        'code'          => $code,
        'redirect_uri'  => 'https://dashboard.bps-pmnet.com/discord-callback.php',
    ]),
    CURLOPT_HTTPHEADER     => ['Content-Type: application/x-www-form-urlencoded'],
]);

$tokenBody = curl_exec($ch);
$tokenCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$tokenErr  = curl_error($ch);
curl_close($ch);

if ($tokenErr || $tokenCode !== 200) {
    error_log("[Discord OAuth] token exchange failed: http=$tokenCode err=$tokenErr body=" . substr((string)$tokenBody, 0, 300));
    fail("Could not reach Discord. Please try again.");
}

$tokenData   = json_decode((string)$tokenBody, true);
$accessToken = $tokenData['access_token'] ?? '';

if ($accessToken === '') {
    fail("Discord did not return a valid token.");
}

// ---------------------------------------------------------------
// 3. Fetch the Discord user profile
// ---------------------------------------------------------------
$ch = curl_init('https://discord.com/api/users/@me');
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT        => 10,
    CURLOPT_HTTPHEADER     => ['Authorization: Bearer ' . $accessToken],
]);

$meBody = curl_exec($ch);
$meCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($meCode !== 200) {
    error_log("[Discord OAuth] /users/@me failed: http=$meCode");
    fail("Could not read your Discord profile. Please try again.");
}

$me        = json_decode((string)$meBody, true);
$discordId = isset($me['id']) ? (string)$me['id'] : '';

if ($discordId === '') {
    fail("Discord did not return a user ID.");
}

$discordUsername = (string)($me['username'] ?? '');
$discordAvatar   = (string)($me['avatar']   ?? '');
$discordEmail   = (string)($me['email']   ?? '');

// ---------------------------------------------------------------
// 4. Look up the linked account — reject if not linked in-game
// ---------------------------------------------------------------
$stmt = $pdo->prepare("
    SELECT id, discord_email
    FROM registered_users
    WHERE discord_id = ?
    LIMIT 1
");
$stmt->execute([$discordId]);
$user = $stmt->fetch();

if (!$user) {
    // First time signing in with this Discord account — register them
    $stmt = $pdo->prepare("
        INSERT INTO registered_users
            (discord_id, discord_email, discord_username, discord_avatar, discord_linked_at, created_at)
        VALUES (?, ?, ?, ?, NOW(), NOW())
    ");
    $stmt->execute([$discordId, $discordEmail, $discordUsername, $discordAvatar]);

    error_log("[Discord OAuth] Registered new user id=$newId discord=$discordUsername");
} else {
    // Returning user — refresh their cached profile
    $stmt = $pdo->prepare("
        UPDATE registered_users
        SET discord_username = ?, discord_avatar = ?
        WHERE id = ?
    ");
    $stmt->execute([$discordUsername, $discordAvatar, (int)$user['id']]);
}

// ---------------------------------------------------------------
// 5. Establish the session
// ---------------------------------------------------------------
session_regenerate_id(true); // prevent session fixation

$token     = bin2hex(random_bytes(32));
$hash      = token_hash($token);
$expiresAt = (new DateTimeImmutable('+30 days'))->format('Y-m-d H:i:s');

$stmt = $pdo->prepare("
    INSERT INTO user_sessions (user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, NOW())
");
$stmt->execute([(int)$user['id'], $hash, $expiresAt]);

$_SESSION['user'] = [
    'id'    => (int)$user['id'],
    'discord_email' => $user['discord_email'],
];
$_SESSION['token'] = $token;

// Remember-me cookie so the session survives a browser restart
setcookie($COOKIE_NAME, $token, [
    'expires'  => time() + (30 * 24 * 60 * 60),
    'path'     => '/',
    'secure'   => true,
    'httponly' => true,
    'samesite' => 'Lax',
]);

header("Location: /");
exit;
