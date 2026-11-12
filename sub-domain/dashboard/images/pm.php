<?php
// pm-proxy.php — Cloudflare-cacheable proxy for Pocket Mortys assets

$asset = $_GET['asset'] ?? '';

// Only allow known image asset paths
if (!preg_match(
    '#^media/com_pocketmortys/assets/[A-Za-z0-9_-]+\.(png|jpg|gif|webp)$#i',
    $asset
)) {
    http_response_code(400);
    exit('Invalid asset path');
}

$url = 'https://pocketmortys.net/' . $asset;

$ch = curl_init($url);

curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_TIMEOUT        => 8,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_USERAGENT      => 'Mozilla/5.0 (compatible; PM-Proxy/1.0)',
    CURLOPT_HTTPHEADER     => [
        'Accept: image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
    ],
]);

$body   = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$ctype  = curl_getinfo($ch, CURLINFO_CONTENT_TYPE);

curl_close($ch);

if ($status !== 200 || empty($body)) {
    http_response_code(502);
    exit('Upstream error');
}

// Remove parameters from upstream Content-Type
$ctype = explode(';', $ctype)[0];

header('Content-Type: ' . $ctype);

// Browser cache: 1 year
header('Cache-Control: public, max-age=31536000, immutable');

// Cloudflare/CDN cache: 1 year
header('CDN-Cache-Control: public, max-age=31536000');

// Don't vary the cached object based on compression
header('Vary: Accept-Encoding');

echo $body;