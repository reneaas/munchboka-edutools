<?php
declare(strict_types=1);

// Server-owned allowlist; never accept a role or email from the client/session.
function lq_is_admin(PDO $db, int $uid): bool {
    if ($uid <= 0) return false;
    $email = lq_query($db, 'SELECT email FROM jp_users WHERE id = ?', [$uid])->fetchColumn();
    return is_string($email) && in_array(strtolower(trim($email)), ['reasa008@osloskolen.no'], true);
}
function lq_require_admin(PDO $db, int $uid): void {
    if (!lq_is_admin($db, $uid)) throw new DomainException('Bare administratorer har tilgang.');
}
function lq_admin_quizzes(PDO $db, int $uid, string $search, int $page): array {
    lq_require_admin($db, $uid);
    $page = max(0, min(100000, $page));
    $where = " WHERE q.title LIKE ? OR u.email LIKE ?";
    $args = ['%'.$search.'%', '%'.$search.'%'];
    $total = (int)lq_query($db, 'SELECT COUNT(*) FROM lq_quizzes q JOIN jp_users u ON u.id = q.owner_id'.$where, $args)->fetchColumn();
    $rows = lq_query($db, 'SELECT q.id, q.title, q.revision, q.updated_at, u.email AS owner_email FROM lq_quizzes q JOIN jp_users u ON u.id = q.owner_id'.$where.' ORDER BY q.updated_at DESC, q.id LIMIT 50 OFFSET '.($page * 50), $args)->fetchAll();
    foreach ($rows as &$row) $row['revision'] = (int)$row['revision'];
    unset($row);
    return ['quizzes'=>$rows, 'total'=>$total, 'page'=>$page];
}
function lq_admin_delete(PDO $db, int $uid, array $input): array {
    lq_require_admin($db, $uid);
    $id = lq_id($input['id'] ?? '');
    $owner = lq_query($db, 'SELECT owner_id FROM lq_quizzes WHERE id = ?', [$id])->fetchColumn();
    if ($owner === false) throw new DomainException('Quizen finnes ikke lenger.');
    $owner = (int)$owner;
    lq_library_prepare($db, $owner);
    return lq_transaction($db, function () use ($db, $owner, $id, $input) {
        // Match the library-before-quiz lock order used by ordinary deletion.
        $library = lq_library_data($db, $owner, true);
        $quiz = lq_query($db, 'SELECT revision FROM lq_quizzes WHERE id = ? AND owner_id = ? FOR UPDATE', [$id, $owner])->fetch();
        if (!$quiz) throw new DomainException('Quizen finnes ikke lenger.');
        if (($input['revision'] ?? null) !== (int)$quiz['revision']) throw new DomainException('Quizen er endret. Oppdater listen før du sletter.');
        lq_query($db, 'DELETE FROM lq_quizzes WHERE id = ? AND owner_id = ?', [$id, $owner]);
        unset($library['quiz_folders'][$id]);
        lq_library_write($db, $owner, $library);
        return ['ok'=>true];
    });
}
