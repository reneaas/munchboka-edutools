<?php
declare(strict_types=1);
// Deployed beside the existing private Jeopardy application, not its credentials.
if (!function_exists('jp_db')) require __DIR__ . '/../app.php';
require_once __DIR__ . '/admin.php';
require_once __DIR__ . '/teams.php';
require_once __DIR__ . '/lightning.php';
require_once __DIR__ . '/race.php';
require_once __DIR__ . '/history.php';
require_once __DIR__ . '/discovery.php';
require_once __DIR__ . '/copy.php';
require_once __DIR__ . '/class-battle.php';
function lq_query(PDO $db, string $sql, array $args = []): PDOStatement {
    $s = $db->prepare($sql); $s->execute($args); return $s;
}
function lq_transaction(PDO $db, callable $fn): mixed {
    $db->beginTransaction();
    try { $r = $fn(); $db->commit(); return $r; }
    catch (Throwable $e) { if ($db->inTransaction()) $db->rollBack(); throw $e; }
}
function lq_id(mixed $id): string {
    if (!is_string($id) || !preg_match('/^[a-f0-9]{32}$/D', $id)) throw new DomainException('Ugyldig ID.');
    return $id;
}
function lq_youtube(string $s): string {
    if ($s === '' || preg_match('/^[a-zA-Z0-9_-]{11}$/D', $s)) return $s;
    $u = parse_url($s);
    if (!$u || !in_array($u['scheme'] ?? '', ['https', 'http'], true)) throw new DomainException('Ugyldig YouTube-lenke.');
    $host = strtolower($u['host'] ?? ''); $id = '';
    if ($host === 'youtu.be') $id = trim($u['path'] ?? '', '/');
    if (in_array($host, ['youtube.com', 'www.youtube.com', 'm.youtube.com'], true)) {
        parse_str($u['query'] ?? '', $params);
        $id = $params['v'] ?? '';
        if (preg_match('~^/(?:embed|shorts)/([a-zA-Z0-9_-]{11})/?$~D', $u['path'] ?? '', $m)) $id = $m[1];
    }
    if (!is_string($id) || !preg_match('/^[a-zA-Z0-9_-]{11}$/D', $id)) throw new DomainException('Ugyldig YouTube-lenke.');
    return $id;
}
function lq_youtube_start(mixed $value): int {
    if (!is_int($value) && !is_string($value)) throw new DomainException('Ugyldig starttid.');
    $text=trim((string)$value);$seconds=null;
    if (preg_match('/^\d*$/D',$text)) $seconds=(float)$text;
    elseif (preg_match('/^(\d+):([0-5]\d)$/D',$text,$m)) $seconds=(float)$m[1]*60+(int)$m[2];
    elseif ($text!=='' && preg_match('/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/D',$text,$m)) $seconds=(float)($m[1]??0)*3600+(float)($m[2]??0)*60+(float)($m[3]??0);
    if ($seconds===null || $seconds<0 || $seconds>2147483647) throw new DomainException('Skriv starttid som 1:30 eller 90 sekunder.');
    return (int)$seconds;
}
function lq_youtube_link_start(string $url): int {
    lq_youtube($url); // Validate the video source before reading its timestamp.
    $parts=parse_url($url);parse_str($parts['query']??'',$query);parse_str($parts['fragment']??'',$fragment);
    return lq_youtube_start($query['t']??$query['start']??$fragment['t']??0);
}
function lq_code(mixed $value): string {
    jp_text($value, 8000); // Validate type, size and UTF-8 without trimming code.
    return $value;
}
function lq_validate(PDO $db, int $uid, mixed $data, bool $draft = false): array {
    if (!is_array($data)) throw new DomainException('Ugyldig quiz.');
    $title = jp_text($data['title'] ?? '', 180); $questions = $data['questions'] ?? null;
    if ($title === '' || !is_array($questions) || !array_is_list($questions) || count($questions) < 1 || count($questions) > 50) throw new DomainException('Gi quizen en tittel og 1–50 spørsmål.');
    // Accept older saved quizzes and clients, but normalize all new saves to speed.
    $scoring = 'speed';
    if (!is_bool($data['private'] ?? false)) throw new DomainException('Ugyldig synlighet.');
    $out = ['private' => $data['private'] ?? false, 'title' => $title, 'scoring' => $scoring, 'questions' => []];
    foreach ($questions as $q) {
        if (!is_array($q) || !in_array($q['type'] ?? '', ['single', 'multi', 'text', 'sort'], true)) throw new DomainException('Ugyldig spørsmålstype.');
        $c = ['type' => $q['type'], 'prompt' => jp_text($q['prompt'] ?? '', 8000), 'code' => lq_code($q['code'] ?? ''),
            'youtube' => jp_text($q['youtube'] ?? '', 500), 'image' => null];
        $c['youtube_start']=$q['youtube_start']??0;
        try { $c['youtube_start']=array_key_exists('youtube_start',$q)?lq_youtube_start($q['youtube_start']):lq_youtube_link_start($c['youtube']); }
        catch (DomainException $e) { if (!$draft) throw $e; }
        try { $c['youtube'] = lq_youtube($c['youtube']); }
        catch (DomainException $e) { if (!$draft) throw $e; }
        $seconds = array_key_exists('seconds', $q) ? $q['seconds'] : 30;
        if ((!$draft && (!is_int($seconds) || $seconds < 5 || $seconds > 600)) || ($draft && $seconds !== null && !is_int($seconds) && !is_float($seconds))) throw new DomainException('Velg 5–600 sekunder.');
        $c['seconds'] = $seconds;
        if (($q['image'] ?? null) !== null) {
            if (!is_array($q['image'])) throw new DomainException('Ugyldig bilde.');
            $id = lq_id($q['image']['id'] ?? null); jp_media($db, $id, $uid, false);
            $alt = jp_text($q['image']['alt'] ?? '', 500);
            $c['image'] = ['id' => $id, 'alt' => $alt];
        }
        if (!$draft && $c['prompt'] === '' && trim($c['code']) === '' && !$c['image'] && !$c['youtube']) throw new DomainException('Spørsmålet trenger innhold.');
        $c['options'] = []; $c['correct'] = []; $c['accepted'] = [];
        if ($c['type'] === 'text') {
            $a = $q['accepted'] ?? [];
            if (!is_array($a) || !array_is_list($a) || (!$draft && count($a) < 1) || count($a) > 20) throw new DomainException('Legg til 1–20 godkjente svar.');
            foreach ($a as $v) { $v = jp_text($v, 500); if (!$draft && $v === '') throw new DomainException('Godkjente svar kan ikke være tomme.'); $c['accepted'][] = $v; }
        } else {
            $opts = $q['options'] ?? []; $correct = $q['correct'] ?? [];
            if (!is_array($opts) || !array_is_list($opts) || (!$draft && count($opts) < 2) || count($opts) > 6 || !is_array($correct) || !array_is_list($correct) || count($correct) > 6 || (!$draft && !$correct)) throw new DomainException('Legg til 2–6 alternativer og marker fasit.');
            foreach ($opts as $v) { $v = jp_text($v, 1000); if (!$draft && $v === '') throw new DomainException('Svaralternativer kan ikke være tomme.'); $c['options'][] = $v; }
            foreach ($correct as $v) if (!is_int($v) || $v < 0 || $v >= count($opts)) throw new DomainException('Ugyldig fasit.');
            $c['correct'] = $draft && $c['type'] === 'sort' ? $correct : array_values(array_unique($correct));
            if ($c['type'] === 'sort') {
                if (!$draft && (count($correct) !== count($opts) || count($c['correct']) !== count($opts))) throw new DomainException('Sorter alle alternativene nøyaktig én gang.');
            } else sort($c['correct']);
            if (!$draft && $c['type'] === 'single' && count($c['correct']) !== 1) throw new DomainException('Velg nøyaktig ett riktig alternativ.');
        }
        $out['questions'][] = $c;
    }
    return $out;
}
// Completeness is separate from safe storage: drafts remain editable, while
// every new room gets a compact snapshot containing only playable questions.
function lq_question_ready(array $q): bool {
    $video = $q['youtube'] ?? '';
    try { lq_youtube($video); lq_youtube_start($q['youtube_start']??0); } catch (DomainException $e) { return false; }
    if (trim($q['prompt'] ?? '') === '' && trim($q['code'] ?? '') === '' && empty($q['image']) && $video === '') return false;
    $seconds = array_key_exists('seconds', $q) ? $q['seconds'] : 30;
    if (!is_int($seconds) || $seconds < 5 || $seconds > 600) return false;
    if ($q['type'] === 'text') {
        $answers = $q['accepted'] ?? [];
        return count($answers) > 0 && !in_array('', array_map('trim', $answers), true);
    }
    $options = $q['options'] ?? []; $correct = $q['correct'] ?? [];
    if (count($options) < 2 || in_array('', array_map('trim', $options), true) || !$correct) return false;
    foreach ($correct as $v) if (!is_int($v) || $v < 0 || $v >= count($options)) return false;
    if ($q['type'] === 'sort') return count($correct) === count($options) && count(array_unique($correct)) === count($options);
    if ($q['type'] === 'single') return count(array_unique($correct)) === 1;
    return $q['type'] === 'multi';
}
function lq_playable_content(array $content, bool $requireQuestions = true): array {
    $content['scoring'] = 'speed';
    $content['questions'] = array_values(array_filter($content['questions'], 'lq_question_ready'));
    if ($requireQuestions && !$content['questions']) throw new DomainException('Quizen har ingen ferdige spørsmål ennå. Fullfør minst ett spørsmål før du starter spillet.');
    return $content;
}
function lq_quiz(PDO $db, int $uid, string $id): array {
    $r = lq_query($db, 'SELECT * FROM lq_quizzes WHERE id = ? AND owner_id = ?', [lq_id($id), $uid])->fetch();
    if (!$r) throw new DomainException('Quizen finnes ikke på din konto.');
    return $r;
}
function lq_save(PDO $db, int $uid, array $input): array {
    $content = lq_validate($db, $uid, $input['content'] ?? null, true);
    if ((($input['id'] ?? '') === '' || ($input['revision'] ?? null) === 0) && !empty($input['folder'])) lq_library_prepare($db, $uid);
    return lq_transaction($db, function () use ($db, $uid, $input, $content) {
        $id = $input['id'] ?? ''; $rev = 1; $json = json_encode($content, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
        $creating = $id !== '' && ($input['revision'] ?? null) === 0
            && lq_query($db, 'SELECT id FROM lq_quizzes WHERE id = ? FOR UPDATE', [lq_id($id)])->fetchColumn() === false;
        if ($id === '' || $creating) {
            $library = !empty($input['folder']) ? lq_library_data($db, $uid, true) : null;
            $folder = $library !== null ? lq_folder_id($library, $input['folder']) : null;
            if ($id === '') $id = bin2hex(random_bytes(16));
            lq_query($db, 'INSERT INTO lq_quizzes (id, owner_id, title, content, revision) VALUES (?, ?, ?, ?, 1)', [$id, $uid, $content['title'], $json]);
            if ($folder !== null) { $library['quiz_folders'][$id] = $folder; lq_library_write($db, $uid, $library); }
        } else {
            $r = lq_query($db, 'SELECT revision, content FROM lq_quizzes WHERE id = ? AND owner_id = ? FOR UPDATE', [lq_id($id), $uid])->fetch();
            if ($r === false) throw new DomainException('Quizen er endret i en annen fane eller utilgjengelig. Kopier arbeidet ditt før du åpner den på nytt.');
            $rev = (int)$r['revision'] + 1;
            $previous = json_decode($r['content'], true, 32, JSON_THROW_ON_ERROR);
            // Old editor tabs must not silently publish an already private quiz.
            if (!array_key_exists('private',$input['content'])) $content['private']=$previous['private'] ?? false;
            if (!$content['private'] && isset($previous['_share'])) $content['_share'] = $previous['_share'];
            $json = json_encode($content, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            // An exact replay after a lost response acknowledges the committed save.
            if (is_int($input['revision'] ?? null) && (int)$r['revision'] === $input['revision'] + 1 && $r['content'] === $json) {
                return ['id'=>$id, 'revision'=>(int)$r['revision']];
            }
            if ((int)$r['revision'] !== ($input['revision'] ?? null)) throw new DomainException('Quizen er endret i en annen fane. Utkastet beholdes; kopier arbeidet ditt før du åpner den nyeste versjonen.');
            // Replace the sole saved content; revision is only a concurrency counter.
            lq_query($db, 'UPDATE lq_quizzes SET title = ?, content = ?, revision = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [$content['title'], $json, $rev, $id]);
        }
        return ['id' => $id, 'revision' => $rev];
    });
}
function lq_delete(PDO $db, int $uid, array $input): array {
    $id = lq_id($input['id'] ?? '');
    lq_library_prepare($db, $uid);
    return lq_transaction($db, function () use ($db, $uid, $id) {
        $library = lq_library_data($db, $uid, true);
        lq_quiz($db, $uid, $id);
        lq_query($db, 'DELETE FROM lq_quizzes WHERE id = ? AND owner_id = ?', [$id, $uid]);
        unset($library['quiz_folders'][$id]);
        lq_library_write($db, $uid, $library);
        return ['ok' => true];
    });
}
function lq_create_room(PDO $db, int $uid, string $id): array {
    $quiz = lq_quiz($db, $uid, $id);
    $content = json_decode($quiz['content'], true, 32, JSON_THROW_ON_ERROR);
    return lq_insert_room($db, $uid, $content);
}
function lq_insert_room(PDO $db, int $uid, array $content): array {
    $content = lq_playable_content($content);
    // Shared-link creation already holds a quiz transaction; cron handles its cleanup.
    if (!$db->inTransaction()) lq_prune_history($db,$uid);
    unset($content['_share']);
    $content['play'] = lq_validate_play('individual', 3);
    $content['lightning'] = ['enabled'=>false,'seconds'=>60];
    $content['game'] = 'regular';
    $snapshot = json_encode($content, JSON_THROW_ON_ERROR);
    for ($attempt = 0; $attempt < 10; $attempt++) {
        $room = bin2hex(random_bytes(16)); $pin = (string)random_int(100000, 999999);
        try {
            lq_query($db, 'INSERT INTO lq_rooms (id, pin, owner_id, content, expires_at) VALUES (?, ?, ?, ?, ?)', [$room, $pin, $uid, $snapshot, time() + 21600]);
            return ['room' => $room, 'pin' => $pin];
        } catch (PDOException $e) { if ($e->getCode() !== '23000') throw $e; }
    }
    throw new DomainException('Kunne ikke lage spillkode. Prøv igjen.');
}
function lq_room(PDO $db, string $id, bool $lock = false): array {
    $r = lq_query($db, 'SELECT * FROM lq_rooms WHERE id = ?' . ($lock ? ' FOR UPDATE' : ''), [lq_id($id)])->fetch();
    if (!$r || (int)$r['expires_at'] <= time()) throw new DomainException('Spillet finnes ikke eller er utløpt.');
    return $r;
}
function lq_join(PDO $db, string $pin, string $name, string $token): array {
    if (!preg_match('/^(?:[0-9]{6}|[0-9]{8})$/D', $pin) || !preg_match('/^[a-f0-9]{64}$/D', $token)) throw new DomainException('Skriv en gyldig spillkode.');
    $name = jp_text($name, 80); if ($name === '') throw new DomainException('Skriv et kallenavn.');
    // Retain existing eight-digit class codes; new class codes start with zero.
    $classCode=strlen($pin)===8||$pin[0]==='0';
    if($classCode)lq_battle_prepare($db);
    return lq_transaction($db, function () use ($db, $pin, $name, $token, $classCode) {
        $class='main';
        if($classCode){
            $entry=lq_query($db,'SELECT room_id,class_id FROM lq_class_codes WHERE pin=?',[$pin])->fetch();
            if(!$entry)throw new DomainException('Spillkoden er ugyldig eller utløpt.');
            $r=lq_room($db,$entry['room_id'],true);$class=$entry['class_id'];
        }else $r = lq_query($db, 'SELECT * FROM lq_rooms WHERE pin = ? FOR UPDATE', [$pin])->fetch();
        if (!$r || (int)$r['expires_at'] <= time()) throw new DomainException('Spillkoden er ugyldig eller utløpt.');
        $content=json_decode($r['content'],true,32,JSON_THROW_ON_ERROR);
        if(in_array(hash('sha256',$token),$content['_kicked'] ?? [],true))throw new DomainException('Du er fjernet fra dette spillet av læreren.');
        $old = lq_query($db, 'SELECT id, room_id FROM lq_players WHERE token_hash = ?', [hash('sha256', $token)])->fetch();
        if(isset($content['_battle']) && !isset($content['_battle']['classes'][$class]))throw new DomainException('Klassen finnes ikke lenger.');
        if ($old && $old['room_id'] === $r['id']) {
            if(isset($content['_battle']) && ($content['_battle']['members'][$old['id']] ?? null)!==$class)throw new DomainException('Du er allerede med i en annen klasse.');
            return ['room' => $r['id']];
        }
        if ($old) throw new DomainException('Denne deltakerøkten tilhører et annet spill.');
        if (isset($content['_battle']) && ($content['_battle']['locked'] || $r['phase']!=='lobby'))throw new DomainException('Klasselistene er låst. Bare eksisterende deltakere kan koble til igjen.');
        if (!isset($content['_battle']) && (int)lq_query($db, 'SELECT COUNT(*) FROM lq_players WHERE room_id = ?', [$r['id']])->fetchColumn() >= 60) throw new DomainException('Spillet er fullt (60 deltakere).');
        $r=lq_advance_locked($db,$r);
        $content=json_decode($r['content'],true,32,JSON_THROW_ON_ERROR);$play=lq_play_settings($content);
        $player=['id'=>bin2hex(random_bytes(16)),'nickname'=>$name];
        lq_query($db, 'INSERT INTO lq_players (id, room_id, nickname, token_hash) VALUES (?, ?, ?, ?)', [$player['id'], $r['id'], $name, hash('sha256', $token)]);
        if(isset($content['_battle']))$content['_battle']['members'][$player['id']]=$class;
        if (($play['mode']==='teams' && $r['phase']!=='lobby') || in_array($r['phase'],['finished','race_done','light_done'],true)) {
            $content['_waiting'][]=$player['id'];
        } elseif (in_array($r['phase'],['race_count','race'],true)) {
            $entry=lq_race_new_entry(['id'=>$player['id'],'name'=>$name,'members'=>[$player]],count($content['questions']));
            $content['_race']['entries'][$entry['id']]=$entry;
        } elseif (in_array($r['phase'],['light_count','lightning'],true)) {
            $content['_lightning']['orders'][$player['id']]=lq_race_order(count($content['questions']));
        }
        lq_query($db,'UPDATE lq_rooms SET content=? WHERE id=?',[json_encode($content,JSON_THROW_ON_ERROR),$r['id']]);
        return ['room' => $r['id']];
    });
}
function lq_eligible_count(PDO $db,array $room): int {
    $content=json_decode($room['content'],true,32,JSON_THROW_ON_ERROR);
    return (int)lq_query($db,'SELECT COUNT(*) FROM lq_players WHERE room_id=?',[$room['id']])->fetchColumn()-count($content['_waiting'] ?? []);
}
function lq_require_eligible(array $room,array $player): void {
    $content=json_decode($room['content'],true,32,JSON_THROW_ON_ERROR);
    if(in_array($player['id'],$content['_waiting'] ?? [],true))throw new DomainException('Du blir med når læreren starter neste spill.');
}
function lq_player(PDO $db, string $room, string $token): array {
    $r = lq_query($db, 'SELECT * FROM lq_players WHERE room_id = ? AND token_hash = ?', [$room, hash('sha256', $token)])->fetch();
    if (!$r) throw new DomainException('Bli med i spillet først.'); return $r;
}
function lq_configure_content(array $content,array $settings): array {
    $game=$settings['game'] ?? lq_game($content);
    if(isset($content['_battle'])&&$game!=='classbattle')throw new DomainException('Opprett et nytt spill for å bytte fra Class Battle.');
    $content['game']=$game;
    if($game==='classbattle'){
        if(!isset($content['_battle']))throw new DomainException('Aktiver Class Battle fra lobbyen først.');
        unset($content['_retained_teams']);
        $content['play']=lq_validate_play('individual',3);$content['lightning']=['enabled'=>false,'seconds'=>60];
        return $content;
    }
    if (!in_array($content['game'],['regular','race','quizlet'],true)) throw new DomainException('Ugyldig spilltype.');
    $previous=lq_play_settings($content);
    $keep=$settings['keep_teams'] ?? ($previous['keep_teams'] ?? false);
    if(!is_bool($keep))throw new DomainException('Ugyldig valg for å beholde lag.');
    $retained=$content['_retained_teams'] ?? $previous['teams'];
    $content['play']=lq_validate_play($settings['mode'] ?? null,$settings['max_team_size'] ?? null);
    $content['play']['keep_teams']=$keep;
    if($keep){
        $content['_retained_teams']=$retained;
        if($content['play']['mode']==='teams'){
            foreach($retained as $team)if(count($team['members'])>$content['play']['max_team_size'])throw new DomainException('Et eksisterende lag er større enn maks lagstørrelse. Øk grensen eller slå av «Behold eksisterende lag».');
            $content['play']['teams']=$retained;
        }
    }elseif($retained){$content['_retained_teams']=$retained;}
    if($content['game']==='quizlet'){
        $limit=lq_quizlet_limit($content);
        if(!$limit)throw new DomainException('Quizen inneholder en spørsmålstype som ikke støttes.');
        if($content['play']['mode']!=='teams')throw new DomainException('Quizlet-like spilles bare med tilfeldige lag.');
    }
    $content['lightning']=lq_validate_lightning($settings['lightning'] ?? lq_lightning_settings($content));
    return $content;
}
function lq_control(PDO $db, int $uid, array $input, string $hostToken = ''): array {
    return lq_transaction($db, function () use ($db, $uid, $input, $hostToken) {
        $r = lq_room($db, $input['room'] ?? '', true);
        lq_require_host($r, $uid, $hostToken);
        $cmd = $input['command'] ?? '';
        // Ending is independent of answer progress, but must target the same playthrough.
        $currentRunFinish=$cmd==='finish' && array_key_exists('run',$input);
        if ($currentRunFinish) lq_require_run($r,$input);
        if (!$currentRunFinish && (int)$r['version'] !== ($input['version'] ?? null)) throw new DomainException('Spillet er allerede oppdatert. Prøv igjen.');
        $phase = $r['phase']; $index = (int)$r['question_index']; $deadline = 0;
        $content = json_decode($r['content'], true, 32, JSON_THROW_ON_ERROR);
        if($phase==='lobby' && ($input['game'] ?? $input['settings']['game'] ?? '')==='classbattle' && !isset($content['_battle'])){
            $members=[];foreach(lq_query($db,'SELECT id FROM lq_players WHERE room_id=?',[$r['id']])->fetchAll() as $player)$members[$player['id']]='main';
            $content['_battle']=['classes'=>['main'=>['name'=>'Class A','pin'=>$r['pin']]],'members'=>$members,'invites'=>[],'locked'=>false];
        }
        if(isset($content['_battle'])&&$cmd==='kick')throw new DomainException('Bruk klassens deltakerliste for å fjerne elever.');
        // Save the visible lobby settings and start under one lock/version check.
        if ($cmd==='next' && $phase==='lobby' && array_key_exists('settings',$input)) {
            if (!is_array($input['settings'])) throw new DomainException('Ugyldige spillinnstillinger.');
            $content=lq_configure_content($content,$input['settings']);
            lq_query($db,'UPDATE lq_rooms SET content=? WHERE id=?',[json_encode($content,JSON_THROW_ON_ERROR),$r['id']]);
        }
        $qs = $content['questions']; $play = lq_play_settings($content);
        $keepTeams=$input['keep_teams'] ?? false;
        if(!is_bool($keepTeams))throw new DomainException('Ugyldig valg for å beholde lag.');
        if ($cmd === 'kick' && $phase === 'lobby') {
            lq_require_run($r,$input);
            $player=lq_query($db,'SELECT id, token_hash FROM lq_players WHERE room_id=? AND id=?',[$r['id'],lq_id($input['player'] ?? null)])->fetch();
            if(!$player)throw new DomainException('Deltakeren finnes ikke i denne lobbyen.');
            $content['_kicked'][]=$player['token_hash'];
            $content['_waiting']=array_values(array_diff($content['_waiting'] ?? [],[$player['id']]));
            foreach(['play','_retained_teams'] as $key){
                $teams=$key==='play'?$content['play']['teams']:$content['_retained_teams'] ?? [];
                foreach($teams as &$team)$team['members']=array_values(array_filter($team['members'],fn($m)=>$m['id']!==$player['id']));unset($team);
                $teams=array_values(array_filter($teams,fn($t)=>count($t['members'])>0));
                if($key==='play')$content['play']['teams']=$teams;elseif(isset($content[$key]))$content[$key]=$teams;
            }
            lq_query($db,'DELETE FROM lq_answers WHERE room_id=? AND player_id=?',[$r['id'],$player['id']]);
            lq_query($db,'DELETE FROM lq_players WHERE room_id=? AND id=?',[$r['id'],$player['id']]);
            lq_query($db,'UPDATE lq_rooms SET content=? WHERE id=?',[json_encode($content,JSON_THROW_ON_ERROR),$r['id']]);
        } elseif ($cmd === 'switch-quiz' && in_array($phase,['lobby','finished','race_done','light_done'],true)) {
            lq_require_run($r,$input);
            // Room media is authorized against the room owner; only that owner can
            // replace its snapshot, and only with one of their own saved quizzes.
            if (!$uid || $uid !== (int)$r['owner_id']) throw new DomainException('Bare eieren kan bytte quiz i denne lobbyen.');
            $quiz=lq_quiz($db,$uid,lq_id($input['quiz'] ?? null));
            $next=lq_playable_content(json_decode($quiz['content'],true,32,JSON_THROW_ON_ERROR));
            unset($next['_share'],$next['_host_hash'],$next['_race'],$next['_lightning'],$next['_waiting'],$next['_finished_at']);
            $next['_kicked']=$content['_kicked'] ?? [];
            $next['_run']=($content['_run'] ?? 0)+1;
            $next['play']=lq_validate_play('individual',3);
            if($keepTeams){
                $teams=$content['_retained_teams'] ?? $play['teams'];
                if(!$teams)throw new DomainException('Det finnes ingen lag å beholde.');
                $next['play']=['mode'=>'teams','max_team_size'=>$play['max_team_size'],'teams'=>$teams,'keep_teams'=>true];
                $next['_retained_teams']=$teams;
            }
            if(isset($content['_battle'])){$next['_battle']=$content['_battle'];$next['_battle']['locked']=false;foreach($next['_battle']['classes'] as &$class)$class['ready']=false;unset($class);}
            $next['game']=isset($next['_battle'])?'classbattle':'regular';$next['lightning']=['enabled'=>false,'seconds'=>60];
            lq_query($db,'DELETE FROM lq_answers WHERE room_id=?',[$r['id']]);
            lq_query($db,'UPDATE lq_rooms SET content=?, expires_at=? WHERE id=?',[json_encode($next,JSON_THROW_ON_ERROR),time()+21600,$r['id']]);
            $phase='lobby';$index=-1;
        } elseif ($cmd === 'restart' && in_array($phase,['finished','race_done','light_done'],true)) {
            $content['scoring']='speed';
            unset($content['_race'],$content['_lightning'],$content['_waiting'],$content['_finished_at']);
            $content['_run']=($content['_run'] ?? 0)+1;
            if(isset($content['_battle'])){$content['_battle']['locked']=false;foreach($content['_battle']['classes'] as &$class)$class['ready']=false;unset($class);}
            if($keepTeams){
                $teams=$content['_retained_teams'] ?? $play['teams'];
                if(!$teams)throw new DomainException('Det finnes ingen lag å beholde.');
                $play['mode']='teams';$play['teams']=$teams;$content['_retained_teams']=$teams;
            }else{$play['teams']=[];unset($content['_retained_teams']);}
            $play['keep_teams']=$keepTeams;$content['play']=$play;
            lq_query($db,'DELETE FROM lq_answers WHERE room_id=?',[$r['id']]);
            lq_query($db,'UPDATE lq_rooms SET content=?, expires_at=? WHERE id=?',[json_encode($content,JSON_THROW_ON_ERROR),time()+21600,$r['id']]);
            $phase='lobby';$index=-1;
        } elseif ($cmd === 'configure' && $phase === 'lobby') {
            $content=lq_configure_content($content,$input);
            lq_query($db, 'UPDATE lq_rooms SET content = ? WHERE id = ?', [json_encode($content, JSON_THROW_ON_ERROR), $r['id']]);
        } elseif ($cmd === 'next' && $phase === 'lobby') {
            if(isset($content['_battle'])){
                if(count($content['_battle']['classes'])<2)throw new DomainException('Inviter minst én annen klasse før du starter Class Battle.');
                if(!count($content['_battle']['members']))throw new DomainException('Vent til minst én elev har blitt med.');
                $content['_battle']['locked']=true;
                lq_query($db,'UPDATE lq_rooms SET content=? WHERE id=?',[json_encode($content,JSON_THROW_ON_ERROR),$r['id']]);
            }
            if ($play['mode'] === 'teams') {
                $roster = lq_query($db, 'SELECT id, nickname FROM lq_players WHERE room_id = ? ORDER BY id', [$r['id']])->fetchAll();
                $play['teams'] = ($play['keep_teams'] ?? false)?lq_retain_teams($content['_retained_teams'] ?? $play['teams'],$roster,$play['max_team_size']):lq_assign_teams($roster, $play['max_team_size']);
                $content['_retained_teams']=$play['teams'];
                $content['play'] = $play;
                lq_query($db, 'UPDATE lq_rooms SET content = ? WHERE id = ?', [json_encode($content, JSON_THROW_ON_ERROR), $r['id']]);
                $phase = 'teams';
            } else {
                $phase = lq_is_race($content) ? 'race_count' : 'countdown';
                if ($phase==='race_count') $r=lq_race_prepare($db,$r,$content);
                $deadline = (int)ceil(microtime(true) * 1000) + 3000;
            }
        } elseif ($cmd === 'next' && $phase === 'teams') {
            $phase = lq_is_race($content) ? 'race_count' : 'countdown';
            if ($phase==='race_count') $r=lq_race_prepare($db,$r,$content);
            $deadline = (int)ceil(microtime(true) * 1000) + 3000;
        } elseif ($cmd === 'reveal' && $phase === 'question') { $phase = 'reveal'; }
        elseif ($cmd === 'leaderboard' && $phase === 'reveal') { $phase = 'leaderboard'; }
        elseif ($cmd === 'next' && $phase === 'leaderboard') {
            $phase = $index + 1 < count($qs) ? 'countdown' : (lq_lightning_settings($content)['enabled'] ? 'light_intro' : 'finished');
            if ($phase === 'countdown') $deadline = (int)ceil(microtime(true) * 1000) + 3000;
        }
        elseif ($cmd === 'next' && $phase === 'light_intro') {
            $r = lq_lightning_prepare($db, $r, $content);
            $phase = 'light_count'; $deadline = (int)ceil(microtime(true)*1000)+3000;
        }
        elseif ($cmd === 'next' && $phase === 'race_done') { $phase = 'finished'; }
        elseif ($cmd === 'next' && $phase === 'light_done') { $phase = 'finished'; }
        elseif ($cmd === 'finish' && $phase !== 'finished') { $phase = 'finished'; }
        else throw new DomainException('Denne handlingen er ikke tilgjengelig nå.');
        lq_transition($db, $r, $phase, $index, $deadline);
        return ['ok' => true, 'state'=>lq_state_payload($db,lq_room($db,$r['id']),null,true)+['can_switch_quiz'=>$uid>0&&$uid===(int)$r['owner_id']]];
    });
}
function lq_transition(PDO $db, array $room, string $phase, int $index, int $deadline): array {
    if (in_array($phase,['finished','race_done','light_done'],true) && !in_array($room['phase'],['finished','race_done','light_done'],true)) {
        // Read the latest snapshot: Race and Lightning may have just persisted it.
        $content=json_decode(lq_query($db,'SELECT content FROM lq_rooms WHERE id = ?',[$room['id']])->fetchColumn(),true,32,JSON_THROW_ON_ERROR);
        $content['_finished_at']=microtime(true);
        $room['content']=json_encode($content,JSON_THROW_ON_ERROR);
        lq_query($db,'UPDATE lq_rooms SET content = ? WHERE id = ?',[$room['content'],$room['id']]);
    }
    lq_query($db, 'UPDATE lq_rooms SET phase = ?, question_index = ?, deadline = ?, version = version + 1 WHERE id = ?', [$phase, $index, $deadline, $room['id']]);
    return array_replace($room, ['phase' => $phase, 'question_index' => $index, 'deadline' => $deadline, 'version' => (int)$room['version'] + 1]);
}
function lq_deadline(array $room): int|float {
    $deadline = (int)$room['deadline'];
    return $deadline > 1000000000000 ? $deadline / 1000 : $deadline;
}
function lq_advance_locked(PDO $db, array $room): array {
    if ($room['phase']==='race_count' && microtime(true)>=lq_deadline($room)) return lq_transition($db,$room,'race',-1,0);
    if (in_array($room['phase'], ['light_count','lightning'], true)) return lq_lightning_advance($db, $room);
    if ($room['phase'] === 'countdown' && microtime(true) >= lq_deadline($room)) {
        $index = (int)$room['question_index'] + 1;
        $questions = json_decode($room['content'], true, 32, JSON_THROW_ON_ERROR)['questions'];
        $room = lq_transition($db, $room, 'question', $index, (int)round((lq_deadline($room) + $questions[$index]['seconds']) * 1000));
    }
    if ($room['phase'] === 'question') {
        $players = lq_eligible_count($db,$room);
        $answers = (int)lq_query($db, 'SELECT COUNT(*) FROM lq_answers WHERE room_id = ? AND question_index = ?', [$room['id'], (int)$room['question_index']])->fetchColumn();
        if (lq_is_done($room, $players, $answers)) $room = lq_transition($db, $room, 'reveal', (int)$room['question_index'], 0);
    }
    return $room;
}
function lq_normalize_answer(string $s): string {
    $s = preg_replace('/[\s\p{Z}]+/u', '', $s);
    $s = function_exists('mb_strtolower') ? mb_strtolower($s, 'UTF-8') : strtolower(strtr($s, ['Æ'=>'æ','Ø'=>'ø','Å'=>'å']));
    // Normalize decimal separators only for a complete numeric answer.
    if (preg_match('/^[+-]?(?:[0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)$/D', $s)) $s = str_replace(',', '.', $s);
    return $s;
}
function lq_grade(array $q, mixed $answer): array {
    if ($q['type'] === 'text') {
        $answer = jp_text($answer, 500);
        if (lq_normalize_answer($answer) === '') throw new DomainException('Skriv et svar.');
        return [$answer, in_array(lq_normalize_answer($answer), array_map('lq_normalize_answer', $q['accepted']), true) ? 1000 : 0];
    }
    if (!is_array($answer) || !array_is_list($answer) || !$answer || count($answer) > 6) throw new DomainException('Velg et svar.');
    foreach ($answer as $v) if (!is_int($v) || $v < 0 || $v >= count($q['options'])) throw new DomainException('Ugyldig svaralternativ.');
    if ($q['type'] === 'sort') {
        if (count($answer) !== count($q['options']) || count(array_unique($answer)) !== count($answer)) throw new DomainException('Sorter alle alternativene nøyaktig én gang.');
        return [$answer, $answer === $q['correct'] ? 1000 : 0];
    }
    $answer = array_values(array_unique($answer)); sort($answer);
    if ($q['type'] === 'single' && count($answer) !== 1) throw new DomainException('Velg ett alternativ.');
    return [$answer, $answer === $q['correct'] ? 1000 : 0];
}
function lq_points(int $grade, string $scoring, int $seconds, float $remaining, bool $hasVideo = false): int {
    if ($grade === 0) return 0;
    if ($scoring !== 'speed') return 1000;
    // Video questions keep full points for the first four seconds. The answer
    // deadline stays unchanged; the remaining interval decays linearly to zero.
    $scoredSeconds = max(1, $seconds - ($hasVideo ? 4 : 0));
    return (int)round(1000 * max(0.0, min(1.0, $remaining / $scoredSeconds)));
}
// Old clients remain compatible for the first game only. Replays require their run ID.
function lq_require_run(array $room,array $input): void {
    $content=json_decode($room['content'],true,32,JSON_THROW_ON_ERROR);
    if (($input['run'] ?? 0)!==($content['_run'] ?? 0)) throw new DomainException('Dette svaret tilhører et tidligere spill. Vent på det nye spillet.');
}
function lq_answer(PDO $db, array $input, string $token): array {
    return lq_transaction($db, function () use ($db, $input, $token) {
        $r = lq_room($db, $input['room'] ?? '', true); $p = lq_player($db, $r['id'], $token);
        lq_require_run($r,$input);lq_require_eligible($r,$p);
        $index = $input['index'] ?? null;
        if (!is_int($index) || $index < 0) throw new DomainException('Ugyldig spørsmål.');
        // Retries return the original acknowledgement, without leaking points before reveal.
        if (lq_query($db, 'SELECT 1 FROM lq_answers WHERE room_id = ? AND player_id = ? AND question_index = ?', [$r['id'], $p['id'], $index])->fetchColumn()) return ['accepted' => true];
        $receivedAt = microtime(true);
        if ($r['phase'] !== 'question' || $index !== (int)$r['question_index'] || $receivedAt >= lq_deadline($r)) throw new DomainException('Spørsmålet er stengt.');
        $content = json_decode($r['content'], true, 32, JSON_THROW_ON_ERROR);
        $q = $content['questions'][$index];
        [$answer, $grade] = lq_grade($q, $input['answer'] ?? null);
        $points = lq_points($grade, $content['scoring'] ?? 'fixed', $q['seconds'], lq_deadline($r) - $receivedAt, !empty($q['youtube']));
        lq_query($db, 'INSERT INTO lq_answers (room_id, player_id, question_index, answer, points) VALUES (?, ?, ?, ?, ?)', [$r['id'], $p['id'], $index, json_encode($answer, JSON_THROW_ON_ERROR), $points]);
        lq_advance_locked($db, $r);
        return ['accepted' => true];
    });
}
function lq_is_done(array $r, int $players, int $answers): bool {
    if ($r['phase'] !== 'question') return false;
    return microtime(true) >= lq_deadline($r) || ($players > 0 && $answers >= $players);
}
function lq_state(PDO $db, string $room, int $uid, string $token, bool $host, string $hostToken = ''): array {
    return lq_transaction($db, function () use ($db, $room, $uid, $token, $host, $hostToken) {
    $r = lq_room($db, $room, true);
    if ($host) lq_require_host($r, $uid, $hostToken);
    if(!$host&&in_array(hash('sha256',$token),json_decode($r['content'],true,32,JSON_THROW_ON_ERROR)['_kicked'] ?? [],true))return ['state'=>'REMOVED'];
    $p = $host ? null : lq_player($db, $room, $token);
    $r = lq_advance_locked($db, $r);
    return lq_state_payload($db, $r, $p, $host)+($host?['can_switch_quiz'=>$uid>0&&$uid===(int)$r['owner_id']]:[]);
    });
}
function lq_state_payload(PDO $db, array $r, ?array $p, bool $host, ?string $battleClass = null): array {
    $room = $r['id'];
    $content = json_decode($r['content'], true, 32, JSON_THROW_ON_ERROR);
    $index = (int)$r['question_index'];
    $players = lq_eligible_count($db,$r);
    $answers = (int)lq_query($db, 'SELECT COUNT(*) FROM lq_answers WHERE room_id = ? AND question_index = ?', [$room, $index])->fetchColumn();
    $revealed = in_array($r['phase'], ['reveal', 'leaderboard', 'countdown', 'finished'], true);
    $states = ['lobby' => 'LOBBY', 'teams' => 'TEAM_OVERVIEW', 'question' => 'QUESTION_ACTIVE', 'reveal' => 'QUESTION_RESULTS', 'leaderboard' => 'LEADERBOARD', 'countdown' => 'COUNTDOWN', 'finished' => 'QUIZ_FINISHED', 'race_count'=>'RACE_COUNTDOWN','race'=>'RACE_ACTIVE','race_done'=>'RACE_FINISHED', 'light_intro'=>'LIGHTNING_INTRO', 'light_count'=>'LIGHTNING_COUNTDOWN', 'lightning'=>'LIGHTNING_ACTIVE', 'light_done'=>'LIGHTNING_FINISHED'];
    $state = ['room' => $room, 'title' => $content['title'], 'phase' => $r['phase'], 'index' => $index,
        'scoring' => $content['scoring'] ?? 'fixed',
        'state' => $states[$r['phase']], 'countdown_end' => in_array($r['phase'], ['countdown','light_count','race_count'], true) ? lq_deadline($r) : null,
        'version' => (int)$r['version'], 'deadline' => lq_deadline($r), 'now' => microtime(true), 'total' => count($content['questions']),
        'players' => $players, 'answers' => $answers];
    $play = lq_play_settings($content);
    $state['mode'] = $play['mode']; $state['max_team_size'] = $play['max_team_size'];
    $state['keep_teams']=$play['keep_teams'] ?? false;
    $state['has_retained_teams']=!empty($content['_retained_teams']);
    $state['teams'] = $play['teams']; $state['my_team'] = null;
    if ($p) foreach ($play['teams'] as $team) {
        if (in_array($p['id'], array_column($team['members'], 'id'), true)) $state['my_team'] = $team['id'];
    }
    $state['run'] = $content['_run'] ?? 0;
    $state['game'] = lq_game($content);
    if($host)$state['quizlet_max_team_size']=lq_quizlet_limit($content);
    $state['lightning'] = lq_lightning_settings($content);
    if ($host) $state['pin'] = $r['pin'];
    $state['waiting_count']=count($content['_waiting'] ?? []);
    if ($p && in_array($p['id'],$content['_waiting'] ?? [],true)) return array_replace($state,['state'=>'WAITING_LOBBY','index'=>-1]);
    if(!$host&&$p&&in_array($r['phase'],['light_done','finished'],true)&&isset($content['_lightning']['orders'][$p['id']])){
        $state['lightning_result']=lq_lightning_result($db,$r,$p['id'],count($content['_lightning']['orders'][$p['id']]));
    }
    if (isset($content['_race']) && in_array($r['phase'],['race_count','race','race_done','finished'],true)) return lq_race_state($r,$p,$state,$content);
    if (in_array($r['phase'], ['light_intro','light_count','lightning','light_done'], true)) return lq_lightning_state($db,$r,$p,$state,$content);
    if (isset($content['questions'][$index]) && $r['phase'] !== 'finished') {
        $q = $content['questions'][$index];
        if (!$revealed) unset($q['correct'], $q['accepted']);
        // Participants receive the current image; video playback stays on the host.
        if (!$host) unset($q['youtube']);
        $state['question'] = $q;
    }
    if ($p) {
        $a = lq_query($db, 'SELECT answer, points FROM lq_answers WHERE room_id = ? AND player_id = ? AND question_index = ?', [$room, $p['id'], $index])->fetch();
        $state['submitted'] = (bool)$a;
        if ($a) $state['answer'] = json_decode($a['answer'], true, 8, JSON_THROW_ON_ERROR);
        if ($a && $revealed) {
            $state['points'] = (int)$a['points'];
            $state['answer_correct'] = lq_grade($content['questions'][$index], $state['answer'])[1] > 0;
        }
    }
    if ($host && $r['phase'] === 'lobby') {
        $state['lobby_players']=lq_query($db,'SELECT id, nickname FROM lq_players WHERE room_id=? ORDER BY nickname, id',[$room])->fetchAll();
        $state['roster']=array_column($state['lobby_players'],'nickname');
    }
    if ($revealed) $state['leaderboard'] = lq_leaderboard($db, $room, $content);
    if ($host && $r['phase'] === 'reveal' && isset($content['questions'][$index])) {
        $cq = $content['questions'][$index]; $counts = array_fill(0, count($cq['options']), 0); $correct = 0;
        $rows = lq_query($db, 'SELECT answer, points FROM lq_answers WHERE room_id = ? AND question_index = ?', [$room, $index])->fetchAll();
        foreach ($rows as $row) {
            $submitted = json_decode($row['answer'], true, 8, JSON_THROW_ON_ERROR);
            if (lq_grade($cq, $submitted)[1] > 0) $correct++;
            if (in_array($cq['type'], ['text', 'sort'], true)) continue;
            foreach ($submitted as $i) if (isset($counts[$i])) $counts[$i]++;
        }
        $state['distribution'] = ['counts' => $counts, 'correct' => $correct, 'answered' => count($rows)];
    }
    return lq_battle_payload($db,$r,$state,$p,$host,$battleClass);
}
function lq_room_media(PDO $db, string $room, int $uid, string $token, bool $host, string $image, string $hostToken = '', string $cohostToken = ''): array {
    $r = lq_room($db, $room);
    if (!$host && $r['phase']==='race') {
        $player=lq_player($db,$room,$token);$content=json_decode($r['content'],true,32,JSON_THROW_ON_ERROR);
        $entry=lq_race_entry($content,$player['id']);
        $q=$content['questions'][$entry['order'][$entry['progress']]];
        if ((lq_game($content)!=='quizlet' && lq_race_active($entry)['id']!==$player['id']) || ($q['image']['id'] ?? '')!==$image) throw new DomainException('Bildet er ikke tilgjengelig.');
        return jp_media($db,lq_id($image),(int)$r['owner_id']);
    }
    if (!$host && $r['phase']==='lightning' && microtime(true)<lq_deadline($r)) {
        $player=lq_player($db,$room,$token);
        $progress=lq_lightning_progress($db,$r,$player['id']);
        $content=json_decode($r['content'],true,32,JSON_THROW_ON_ERROR);
        $question=$progress['index'] !== null ? $content['questions'][$progress['index']] : null;
        if (($question['image']['id'] ?? '') !== $image) throw new DomainException('Bildet er ikke tilgjengelig.');
        return jp_media($db,lq_id($image),(int)$r['owner_id']);
    }
    if ($host) { if($cohostToken!=='')lq_battle_class(json_decode($r['content'],true,32,JSON_THROW_ON_ERROR),$cohostToken);else lq_require_host($r, $uid, $hostToken); }
    else {
        $player=lq_player($db,$room,$token);
        $content=json_decode($r['content'],true,32,JSON_THROW_ON_ERROR);
        if (in_array($player['id'],$content['_waiting'] ?? [],true)) throw new DomainException('Vent til neste spill.');
    }
    $content = json_decode($r['content'], true, 32, JSON_THROW_ON_ERROR);
    $q = $content['questions'][(int)$r['question_index']] ?? null;
    if (!in_array($r['phase'], ['question','reveal','leaderboard'], true) || ($q['image']['id'] ?? '') !== $image) throw new DomainException('Bildet er ikke tilgjengelig.');
    return jp_media($db, lq_id($image), (int)$r['owner_id']);
}

require_once __DIR__ . '/library.php';
require_once __DIR__ . '/sharing.php';
require_once __DIR__ . '/auth.php';
