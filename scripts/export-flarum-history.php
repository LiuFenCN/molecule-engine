<?php
/**
 * 从旧 Flarum/MySQL 站点导出「历史记录增量迁移包」：
 *   notifications  —— 通知（映射成新站 kind / message / discussion_id / post_id）
 *   exp_logs       —— 原 fcl_exp_logs 经验流水
 *   reply_parents  —— 原 cathi_shop_reply_parents 楼中楼关系
 *   shop_history   —— 原 cathi_shop_history 商城浏览历史
 *
 * 用法：
 *   php scripts/export-flarum-history.php /path/to/flarum/config.php > flarum-history.json
 *
 * 只读数据库，不修改旧站。若数据库 host 是容器名（宿主机不可解析），
 * 可用环境变量 FLARUM_DB_HOST=127.0.0.1 覆盖。
 */

if ($argc < 2) {
    fwrite(STDERR, "usage: php export-flarum-history.php <flarum-config.php> [output.json]\n");
    exit(1);
}

$cfg = include $argv[1];
$db = $cfg['database'] ?? $cfg;
$host = getenv('FLARUM_DB_HOST') ?: ($db['host'] ?? '127.0.0.1');
if ($host === 'localhost' || str_starts_with($host, '1Panel-')) {
    $host = '127.0.0.1';
}
$port = $db['port'] ?? 3306;
$prefix = $db['prefix'] ?? '';
if (!preg_match('/^[A-Za-z0-9_]*$/', $prefix)) {
    fwrite(STDERR, "invalid table prefix\n");
    exit(1);
}

$pdo = new PDO(
    "mysql:host={$host};port={$port};dbname={$db['database']};charset=utf8mb4",
    $db['username'],
    $db['password'],
    [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
);

function table_exists(PDO $pdo, string $table): bool {
    $st = $pdo->prepare("SHOW TABLES LIKE ?");
    $st->execute([$table]);
    return (bool)$st->fetchColumn();
}

function iso_ts($dt): string {
    $dt = trim((string)$dt);
    return strlen($dt) === 19 ? str_replace(' ', 'T', $dt) : $dt;
}

function utc_ts($dt): int {
    $dt = trim((string)$dt);
    if ($dt === '') return 0;
    $d = DateTime::createFromFormat('Y-m-d H:i:s', $dt, new DateTimeZone('UTC'));
    if ($d === false) {
        $d = DateTime::createFromFormat('Y-m-d\TH:i:s', $dt, new DateTimeZone('UTC'));
    }
    return $d ? $d->getTimestamp() : 0;
}

// 旧任务 id -> 标题（用于 quest_done 通知文案）
$quest_titles = [];
$quest_table = $prefix . 'cathi_linkage_quests';
if (table_exists($pdo, $quest_table)) {
    foreach ($pdo->query("SELECT id, title FROM `$quest_table`") as $q) {
        $quest_titles[(int)$q['id']] = (string)$q['title'];
    }
}

$notifications = [];
$post_types = ['userMentioned', 'postMentioned', 'newPost', 'vote'];
$sql = "SELECT n.id, n.user_id, n.from_user_id, n.type, n.subject_id, n.created_at, n.read_at, n.data,
               p.discussion_id AS post_discussion_id
          FROM `{$prefix}notifications` n
          LEFT JOIN `{$prefix}posts` p ON p.id = n.subject_id
         WHERE COALESCE(n.is_deleted, 0) = 0
         ORDER BY n.id ASC";
foreach ($pdo->query($sql) as $n) {
    $type = (string)$n['type'];
    $subject = (int)$n['subject_id'];
    $data = json_decode((string)($n['data'] ?? ''), true);
    if (!is_array($data)) $data = [];
    $post_id = null;
    $discussion_id = null;
    if (in_array($type, $post_types, true) && $n['post_discussion_id'] !== null) {
        $post_id = $subject;
        $discussion_id = (int)$n['post_discussion_id'];
    }
    if ($type === 'userMentioned' || $type === 'postMentioned') {
        $kind = 'mention';
        $message = '在帖子中提到了你';
    } elseif ($type === 'newPost') {
        $kind = 'reply';
        $message = '回复了你的主题';
    } elseif ($type === 'vote') {
        $kind = 'like';
        $message = '赞了你的帖子';
    } elseif ($type === 'levelUpdated') {
        $kind = 'level_updated';
        $level = isset($data['level']) ? (string)$data['level'] : '';
        $message = $level !== '' ? "等级提升为「{$level}」" : '等级提升了';
    } elseif ($type === 'quest_done') {
        $kind = 'quest_done';
        $title = $quest_titles[$subject] ?? '';
        $message = $title !== '' ? "完成了任务「{$title}」" : '完成了一个任务';
    } else {
        $kind = $type;
        $message = '有一条新通知';
    }
    $actor = (int)($n['from_user_id'] ?? 0);
    if ($actor <= 0) $actor = (int)$n['user_id'];
    $notifications[] = [
        'id' => (int)$n['id'],
        'user_id' => (int)$n['user_id'],
        'actor_user_id' => $actor,
        'kind' => $kind,
        'discussion_id' => $discussion_id,
        'post_id' => $post_id,
        'message' => $message,
        'is_read' => $n['read_at'] !== null ? 1 : 0,
        'created_at' => iso_ts($n['created_at']),
        'created_at_ts' => utc_ts($n['created_at']),
    ];
}

$exp_logs = [];
$exp_table = $prefix . 'fcl_exp_logs';
if (table_exists($pdo, $exp_table)) {
    foreach ($pdo->query("SELECT id, user_id, exp, old_exp, new_exp, type, relationship, created_at FROM `$exp_table` ORDER BY id ASC") as $r) {
        $exp_logs[] = [
            'id' => (int)$r['id'],
            'user_id' => (int)$r['user_id'],
            'exp' => (int)$r['exp'],
            'old_exp' => (int)$r['old_exp'],
            'new_exp' => (int)$r['new_exp'],
            'type' => (string)($r['type'] ?? ''),
            'relationship' => (string)($r['relationship'] ?? ''),
            'created_at' => iso_ts($r['created_at']),
        ];
    }
}

$reply_parents = [];
$rp_table = $prefix . 'cathi_shop_reply_parents';
if (table_exists($pdo, $rp_table)) {
    foreach ($pdo->query("SELECT post_id, parent_id, created_at FROM `$rp_table` ORDER BY id ASC") as $r) {
        $reply_parents[] = [
            'post_id' => (int)$r['post_id'],
            'parent_id' => (int)$r['parent_id'],
            'created_at' => iso_ts($r['created_at']),
        ];
    }
}

$shop_history = [];
$sh_table = $prefix . 'cathi_shop_history';
if (table_exists($pdo, $sh_table)) {
    foreach ($pdo->query("SELECT id, user_id, discussion_id, viewed_at FROM `$sh_table` ORDER BY id ASC") as $r) {
        $shop_history[] = [
            'id' => (int)$r['id'],
            'user_id' => (int)$r['user_id'],
            'discussion_id' => (int)$r['discussion_id'],
            'viewed_at' => iso_ts($r['viewed_at']),
        ];
    }
}

$user_stats = [];
$stats_table = $prefix . 'cathi_linkage_stats';
if (table_exists($pdo, $stats_table)) {
    foreach ($pdo->query("SELECT user_id, created_at, exp, level, points, updated_at FROM `$stats_table` ORDER BY user_id ASC") as $r) {
        $user_stats[] = [
            'user_id' => (int)$r['user_id'],
            'exp' => (int)$r['exp'],
            'level' => (int)$r['level'],
            'points' => (int)$r['points'],
            'created_at' => iso_ts($r['created_at']),
            'updated_at' => iso_ts($r['updated_at']),
        ];
    }
}

$user_quests = [];
$uq_table = $prefix . 'cathi_linkage_user_quests';
if (table_exists($pdo, $uq_table)) {
    foreach ($pdo->query("SELECT id, user_id, quest_id, progress, completed, claimed, period, created_at, updated_at FROM `$uq_table` ORDER BY id ASC") as $r) {
        $user_quests[] = [
            'id' => (int)$r['id'],
            'user_id' => (int)$r['user_id'],
            'quest_id' => (int)$r['quest_id'],
            'progress' => (int)$r['progress'],
            'completed' => (int)$r['completed'],
            'claimed' => (int)$r['claimed'],
            'period' => (string)$r['period'],
            'created_at' => iso_ts($r['created_at']),
            'updated_at' => iso_ts($r['updated_at']),
        ];
    }
}

$out = [
    'notifications' => $notifications,
    'exp_logs' => $exp_logs,
    'reply_parents' => $reply_parents,
    'shop_history' => $shop_history,
    'user_stats' => $user_stats,
    'user_quests' => $user_quests,
];
$json = json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
if ($argc >= 3) {
    file_put_contents($argv[2], $json);
} else {
    echo $json;
}
fwrite(STDERR, sprintf(
    "exported: notifications=%d exp_logs=%d reply_parents=%d shop_history=%d user_stats=%d user_quests=%d\n",
    count($notifications), count($exp_logs), count($reply_parents), count($shop_history), count($user_stats), count($user_quests)
));