<?php
/**
 * Plugin Name: SeoMeow site-sync receiver
 * Description: Receives posts from SeoMeow site-sync (a signed webhook) and creates or updates WordPress posts. Stores no SeoMeow passwords; the only secret is the webhook signing secret.
 * Version: 0.1.0
 * Requires PHP: 7.4
 * License: Apache-2.0
 *
 * Install: copy the seomeow-site-sync folder to wp-content/plugins/ and activate it.
 * Secret: add to wp-config.php
 *     define('SEOMEOW_SITE_SYNC_SECRET', 'whsec_...');
 * Webhook address for site-sync (webhook_url): https://<your-site>/wp-json/seomeow/v1/webhook
 *
 * What it does with `post.changed`:
 *   created / edited  -> wp_insert_post / wp_update_post found by the meta key _seomeow_post_id;
 *                        title, content (passed through wp_kses_post), excerpt, slug, tags;
 *                        status "publish" or "draft" (the owner's publish_mode)
 *   unpublished       -> the post goes to the trash
 * The same event id twice -> {"duplicate": true}, nothing is written again.
 * Answer: {"url": "<permalink>", "id": <WordPress post id>}.
 */

if (!defined('ABSPATH')) {
    exit;
}

const SEOMEOW_SS_TOLERANCE = 300;

function seomeow_ss_secret()
{
    if (defined('SEOMEOW_SITE_SYNC_SECRET')) {
        return (string) SEOMEOW_SITE_SYNC_SECRET;
    }
    return (string) get_option('seomeow_site_sync_secret', '');
}

/** t=<unix>,v1=<hex>[,v1=<hex>]; v1 = HMAC-SHA256(secret, "<t>.<raw body>"). */
function seomeow_ss_verify($raw, $header, $secret, $now = null)
{
    if (!$header || !$secret) {
        return false;
    }
    $t = null;
    $sigs = array();
    foreach (explode(',', $header) as $part) {
        $kv = explode('=', trim($part), 2);
        if (count($kv) !== 2) {
            continue;
        }
        if ($kv[0] === 't' && ctype_digit($kv[1])) {
            $t = (int) $kv[1];
        }
        if ($kv[0] === 'v1' && preg_match('/^[0-9a-f]{64}$/i', $kv[1])) {
            $sigs[] = strtolower($kv[1]);
        }
    }
    $now = $now === null ? time() : $now;
    if ($t === null || abs($now - $t) > SEOMEOW_SS_TOLERANCE) {
        return false;
    }
    $expected = hash_hmac('sha256', $t . '.' . $raw, $secret);
    foreach ($sigs as $sig) {
        if (hash_equals($expected, $sig)) {
            return true;
        }
    }
    return false;
}

function seomeow_ss_find_post($seomeow_id)
{
    $found = get_posts(array(
        'post_type' => 'post',
        'post_status' => 'any',
        'meta_key' => '_seomeow_post_id',
        'meta_value' => $seomeow_id,
        'numberposts' => 1,
        'fields' => 'ids',
    ));
    return $found ? (int) $found[0] : 0;
}

function seomeow_ss_handle(WP_REST_Request $request)
{
    $raw = $request->get_body();
    // The same 5 MB limit as the other receivers (PHP has already read the body; post_max_size bounds that).
    if (strlen($raw) > 5 * 1024 * 1024) {
        return new WP_REST_Response(array('error' => 'too_large'), 413);
    }
    if (!seomeow_ss_verify($raw, $request->get_header('x-seomeow-signature'), seomeow_ss_secret())) {
        return new WP_REST_Response(array('error' => 'bad_signature'), 401);
    }
    $event = json_decode($raw, true);
    // The same slug rule as the other receivers: starts with a letter or digit, no "..", at most 200.
    if (!is_array($event) || ($event['type'] ?? '') !== 'post.changed' || !isset($event['data']['slug'])
        || !is_string($event['data']['slug']) || !preg_match('/^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/', $event['data']['slug'])) {
        return new WP_REST_Response(array('error' => 'bad_event'), 400);
    }
    $data = $event['data'];
    $seen_key = 'seomeow_ss_' . md5((string) $event['id']);
    $seen = get_transient($seen_key);
    if ($seen !== false) {
        return new WP_REST_Response(array('duplicate' => true, 'url' => $seen), 200);
    }

    $existing = seomeow_ss_find_post((string) $data['post_id']);
    if ($data['action'] === 'unpublished') {
        if ($existing) {
            wp_trash_post($existing);
        }
        set_transient($seen_key, '', 7 * DAY_IN_SECONDS);
        return new WP_REST_Response(array('ok' => true), 200);
    }
    $post = $data['post'] ?? null;
    if (!is_array($post) || ($post['slug'] ?? '') !== $data['slug']) {
        return new WP_REST_Response(array('error' => 'bad_event'), 400);
    }
    $fields = array(
        'post_type' => 'post',
        'post_title' => sanitize_text_field($post['title'] !== '' ? $post['title'] : $post['slug']),
        'post_content' => wp_kses_post($post['html']),
        'post_excerpt' => sanitize_text_field($post['description']),
        'post_name' => sanitize_title($post['slug']),
        'post_status' => $data['publish_mode'] === 'draft' ? 'draft' : 'publish',
        'post_date_gmt' => gmdate('Y-m-d H:i:s', strtotime($post['created_at'])),
        'meta_input' => array('_seomeow_post_id' => (string) $post['id'], '_seomeow_url' => esc_url_raw($post['seomeow_url'])),
    );
    if ($existing) {
        $fields['ID'] = $existing;
        $id = wp_update_post($fields, true);
    } else {
        $id = wp_insert_post($fields, true);
    }
    if (is_wp_error($id)) {
        return new WP_REST_Response(array('error' => $id->get_error_message()), 500);
    }
    if (!empty($post['tags'])) {
        wp_set_post_tags($id, array_map('sanitize_text_field', $post['tags']), false);
    }
    $url = $fields['post_status'] === 'publish' ? get_permalink($id) : null;
    set_transient($seen_key, $url, 7 * DAY_IN_SECONDS);
    return new WP_REST_Response(array('url' => $url, 'id' => $id), 200);
}

add_action('rest_api_init', function () {
    register_rest_route('seomeow/v1', '/webhook', array(
        'methods' => 'POST',
        'callback' => 'seomeow_ss_handle',
        // Authenticated by the HMAC signature in seomeow_ss_handle, not by a WordPress user.
        'permission_callback' => '__return_true',
    ));
});
