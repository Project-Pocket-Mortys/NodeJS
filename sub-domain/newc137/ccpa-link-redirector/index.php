<?php
// Define your target destination URLs here
$home_url   = 'https://newc137.bps-pmnet.com/';   // Replace with your actual terms & conditions page URL
$privacy_url = 'https://newc137.bps-pmnet.com/#data-collection'; // Replace with your actual privacy policy page URL
$terms_url   = 'https://newc137.bps-pmnet.com/#acceptance';   // Replace with your actual terms & conditions page URL

// Get and sanitize the 'link' parameter from the query string
$link = isset($_GET['link']) ? trim(strtolower($_GET['link'])) : '';

// Match the requested link type and redirect
switch ($link) {
    case 'privacy':
        header('Location: ' . $privacy_url, true, 302);
        exit;

    case 'terms':
        header('Location: ' . $terms_url, true, 302);
        exit;

    case 'center':
        header('Location: ' . $home_url, true, 302);
        exit;

    default:
        // Fallback if no valid link was provided
        http_response_code(400);
        echo "<!DOCTYPE html>
        <html lang='en'>
        <head>
            <meta charset='UTF-8'>
            <title>Invalid Request</title>
            <style>
                body { font-family: sans-serif; background: #0b0f19; color: #f3f4f6; text-align: center; padding-top: 10vh; }
                .card { background: #131b2e; border: 1px solid #1e293b; display: inline-block; padding: 40px; border-radius: 12px; max-width: 400px; }
                h2 { color: #f87171; margin-top: 0; }
                a { color: #38bdf8; text-decoration: none; }
                a:hover { text-decoration: underline; }
            </style>
        </head>
        <body>
            <div class='card'>
                <h2>Invalid Redirect</h2>
                <p>The requested destination link is missing or invalid.</p>
                <p><a href='/'>Return to Home</a></p>
            </div>
        </body>
        </html>";
        exit;
}
?>