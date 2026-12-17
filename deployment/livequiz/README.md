# Livequiz proof of concept

A teacher-controlled classroom quiz at `https://quiz.munchboka.no/`.
Uses PHP 8.4 and the **existing Jeopardy MySQL database**. No second database,
WebSocket subscription, Node server or build step is required on the host.
Deployment status is recorded at the end of this file.

## Copy selected questions (local implementation)

Existing questions start collapsed when opening a saved quiz; newly added questions
and the first question in a new quiz start expanded. Use **Utvid** to edit a question.

In the quiz editor, toggle **Velg spørsmål** on individual questions, or use
**Velg alle spørsmål** and **Fjern alle valg**. Selection stays with each question
when it is moved or collapsed. Choose **Kopier valgte spørsmål**, pick another
quiz from your account (including quizzes in folders), and choose **Kopier spørsmål**.
The selected questions, including current edits, are appended in their current
order. Existing target questions and privacy settings are preserved. The total
must stay within the existing 50-question limit.

This uses the existing authenticated, revision-checked save API and its exact
request retry support. A concurrent target edit produces a conflict instead of
being overwritten. After an uncertain response, **Prøv igjen** resends the same
request to avoid appending twice. No database migration is required.

Validation: `tests/copy-questions-browser.cjs` uses the isolated browser fixture
below to check selection, append order, current edits, privacy, capacity, retry
and concurrent-edit behavior, and mobile layout. Deploy `public/app.js` to release
this feature.

## Quiz administration

The verified account `reasa008@osloskolen.no` is the site administrator. After
this change is deployed, sign in and choose **Administrer quizer** in the header
(or open `?admin=1`). Search by title or owner email, then choose **Slett quiz**
and confirm the title and owner. The list includes private and unfinished quizzes,
with 50 results per page. Question content is not exposed by the admin list.

Admin permission is checked against the authenticated user's current database
email on every request in `private/livequiz/admin.php`; client-supplied roles and
session email do not grant access. Changing administrators requires editing that
server-owned allowlist and deploying it. There is no database migration.

Deletion is permanent, removes the quiz from its owner's folder, and invalidates
public access and share links. Existing game snapshots and media remain intact.
A revision check prevents deletion when a quiz has changed since the list loaded.
Ordinary users retain deletion of their own quizzes under **Mine quizer**.

Validation: `php deployment/livequiz/tests/admin.php` checks permissions, private
quiz cleanup, stale revisions, share links and preservation of started games;
`tests/folders.php` covers ordinary library behavior. `tests/admin-browser.cjs`
uses the disposable `tests/prepare-local.py` fixture to check admin navigation,
API authorization, CSRF protection, cancellation and confirmed deletion. This
change is local until deployed through the existing deployment workflow.

## Class Battle (local implementation)

Choose **Class Battle** in the host lobby's **Spilltype** selector. The main class
starts as **Class A** and uses the existing six-digit room code. Rename it and
choose **Inviter medvert** once for each additional teacher. Each invitation is a
separate 256-bit bearer capability, delivered in the URL fragment. Teachers enter
their class name and receive a distinct six-digit student code, just like the main classroom. New co-host
codes start with zero, which must be included. Existing eight-digit codes remain
valid for their current sessions. Reopening an invitation resumes the same
class rather than creating another. Invitations are for teachers, not students.

The main host can also enter **Navn på ny klasse** and choose **Opprett klasse**
to create a class and its student code immediately, without sending a link.
Existing unused invitations have the same class-creation option. The host can
rename any created class in its invitation card; co-hosts can rename their own
class. Names can be changed in the lobby without changing codes or membership.
Sharing the invitation later opens that existing class directly for its co-host.

For classes sharing one room, choose **Vis alle klassekoder** in the host or
co-host lobby. A responsive tile display shows every class name, student code
(including leading zeroes), and live participant count. **Tilbake til lobbyen**
or Escape restores the ordinary lobby. The display closes automatically when
play starts. Class-code lists are sent only to hosts, not students.

During play, hosts and co-hosts have a quiet **Klassekoder** button beside the
game controls. It opens a compact list of class names and codes, closed with
**Lukk** or Escape. Polling leaves it open; a game phase change closes it so the
next screen remains accessible. Opening the list does not pause or reset the timer.
Disconnected students can enter their original class code in the same browser
tab to resume their existing participant session, class and score. The session
is stored in sessionStorage; a new tab/device or cleared storage cannot recover
that identity by code and nickname alone. Class roster locks remain enforced.

Validation: `tests/class-battle.php` and `tests/class-battle-browser.cjs` cover
host-only code access, mobile layout, unchanged deadlines, and code-based rejoining
with the original class and score. This UI change requires deploying `public/app.js`
and `public/app.css`; no database migration is required.

New invitations remain in a numbered list after refresh, with individual copy
buttons, accepted class names, and revocation for unused links. Only the main
host receives the recoverable links; co-host and student payloads omit them.
Invitations created before this update remain valid but cannot be reconstructed
from their stored hashes.

Co-hosts can toggle **Klar** in the lobby. Shared readiness survives reconnects,
is informational only, and resets on replay or quiz change. The main host can
start with zero co-hosts ready (the existing two-class/one-student requirement
still applies).

Class Battle selects music once on the server for each lobby/run and question,
using the existing music folders. The selected track and authoritative start
time are shared by all hosts. The existing audio player seeks approximately to
that timeline, including after reconnect or autoplay unlock. The shared lobby
track loops; other modes retain their random lobby playlist. Volume and mute
remain local, and autoplay failures never block gameplay.

Final host screens show **MVPs** below the class standings: the globally highest
three individual totals, with class names. Equal scores are ordered by immutable
player ID so every classroom sees the same podium. Fewer players produce fewer
cards. The winning class remains the primary result.

All classes use one `lq_rooms` record, the same deadlines and question sequence,
and the existing individual answer/score records. Class metadata, invitation
hashes, main-host-only recoverable invitation links, and server-owned participant-to-class assignments live in `_battle` in
that room's JSON. `lq_class_codes` resolves additional codes to the shared room
and class. New codes use 000001–099999, while main rooms use 100000–999999,
so the namespaces cannot collide even during concurrent creation. The unique
class-code index handles collisions between co-host codes. The eight-character
column remains unchanged to support older active sessions.
The additive table is in `schema.sql` and is also prepared before first use;
`cleanup.php` removes entries whose rooms have been pruned. No new service or
package is required. Deploy the new `class-battle.php` alongside the changed app,
index, JavaScript, CSS and cleanup files; the existing packaging includes it.

Only the main host controls progression, including restart and switching quizzes.
Co-hosts use the same projected question/results display with scoped read and
current-image access, and can rename their class, remove their own students or
leave while the lobby is open. Leaving removes that class and its students and
revokes its invitation. A student code never grants host access. Main-host
controls independently reject co-host capabilities on the server.

Starting requires at least two registered classes and one student. Class lists
and roster membership then lock atomically with the start. New students/classes
are rejected; existing student tokens and co-host invitations reconnect normally.
Restart opens the lobby again, preserving classes and codes; switching quizzes
also retains the Class Battle. Randomized teams and Lightning Round do not apply
to this mode. Existing modes retain their own allocation and late-join behavior.
Class Battle removes the ordinary room's total 60-player cap to accommodate
multiple full classes; production capacity remains subject to hosting limits.

Class averages include only members who have submitted at least one answer in
the current game, including incorrect, zero-point answers. Members who have never
answered remain in the roster and individual results but do not lower the average.
Classes are ranked by exact rational mean of these cumulative individual points
(cross-products), then rounded to whole points for display. Ties share a rank;
classes with no answers are unranked. Class standings are live on every display. The main host can expand
individual results for every class; co-hosts can expand only their own class.
Final screens prominently identify the winner or tied winners.

Validation: `tests/class-battle.php` covers scoped permissions, invalid/expired
codes, repeat invitations, leaving, roster locks/reconnects, duplicate answers,
media access, averages, exact ties, replay, stale lobby actions, and more than 60 players. The browser
suite `tests/class-battle-browser.cjs` plays two questions with three teacher
sessions and classes of 3, 2 and 1 students, including concurrent submissions,
shared deadlines, direct API permission checks and reconnects. Existing team,
Race, Quizlet-like, sorting, Lightning, switching and history backend suites pass.
The full normal-game and randomized-team-average browser suites also pass.
Tests use SQLite and localhost PHP; production MySQL concurrency and multi-school
network latency have not been load-tested. This feature is not yet deployed.

## Saving incomplete questions

A named quiz can be saved with empty or incomplete questions. The editor labels
questions as ready or unfinished and shows how many will be included in play.
Draft fields, including partial answers, video links and unfinished timers, remain
in the saved quiz and in editable copies. Field types, size limits and image
ownership are still validated; a title and 1–50 question slots are required.

A question is playable when it has content (text, code, image or valid video), a
valid 5–600 second timer, and a complete answer key. Choice questions require at
least two nonempty alternatives; typed questions require nonempty accepted
answers; sorting questions require a complete ordering. Incomplete questions are
omitted from preview and new game snapshots, preserving the order of complete
questions. This applies to owner, public and shared starts, switching quizzes in
an existing lobby, and all game modes. Public question counts reflect playable
questions. Existing game snapshots are unchanged.

Quizzes containing only drafts can be saved but cannot start a game until at
least one question is complete. Playing never removes drafts from the editor.
No database migration is needed.

Validation: `php tests/drafts.php` and `node tests/drafts-browser.cjs` cover draft
round trips, partial fields, all-draft guards, filtered previews and game snapshots,
sharing, copying, switching, counts, later completion and retained access checks.

## Editor timeout recovery

Every edit is backed up in localStorage, separately per account, quiz and editor
instance. Reopening the editor offers recovery or explicit discard, including
incomplete questions and work not yet saved to the server. Confirmed saves
clear the corresponding backup. Drafts retain references to uploaded images;
unfinished file uploads must be selected again. Storage failures are shown.

Edits save automatically after 1.5 seconds without changes, and every 15 seconds
while typing continuously. A title is required; incomplete questions are saved.
**Lagre quiz** is also available for immediate saving. A requested save retries network
failures, timeouts, expired sessions and temporary server errors with 2–60 second
backoff. Retries send the original snapshot; edits made during saving are saved
in a subsequent request. Stable client-generated IDs and exact-content revision
checks prevent duplicate creations or revision increments after a lost response.
Validation errors and real revision conflicts retain the draft without overwriting
newer server content. New quizzes retain their destination folder through recovery.

Each save overwrites the current quiz in its existing database row. No earlier
quiz versions are stored. The internal revision counter prevents conflicting
edits and duplicate retries; it is not displayed as a saved version. Already
started games keep their own gameplay snapshot.

Editor saves, uploads and game creation refresh the session/CSRF token first.
A five-minute visible-editor heartbeat keeps the PHP session active; the existing
eight-hour authentication limit and credential revocation still apply. Login can
be renewed in another tab, then saving resumes in the original editor. Both the
client and mutation endpoint check that the account still matches.

Validation: `php tests/autosave.php`, `node tests/autosave-browser.cjs`, and
`node tests/editor-recovery-browser.cjs`
against the disposable `tests/prepare-local.py` fixture. The browser check covers
committed saves with lost responses, stalled requests, token rotation, expired
login, edits during saving, local recovery after reload, account mismatch and
revision conflicts. SQLite tests do not verify production MySQL lock scheduling.

## Optional Lightning Round (Lynrunde)

In the room lobby, enable **Aktiver lynrunde**, choose **Varighet på lynrunde
(sekunder)**, and save the game settings. It defaults to disabled and 60 seconds;
valid durations are 5–600 integer seconds. This is a session setting, including
sessions created by guest hosts through share links.

Normal gameplay and the last normal results/leaderboard remain unchanged. The
last leaderboard's **Start lynrunde** opens an introduction. The teacher starts
the shared 3–2–1 countdown, after which all clients use one server deadline. The
teacher sees only the Lightning Round heading and timer; participants answer
independently, with no intervening answer reveal, charts or countdowns. Completing
all questions displays a waiting screen. Expiry or completion by every eligible
participant opens the final leaderboard; only the host can finish the game.

Implementation:

- `lightning.php` handles configuration, eligible participant membership, independent
  Fisher–Yates question orders, progress, answering and completion. Orders are
  stored in the existing room JSON at countdown start. Late individual entrants
  receive a fresh order with the same remaining deadline; late team entrants wait
  for the next game. Existing participant tokens can reconnect. Every original question is
  included once per participant, including typed/multiple-answer questions.
- Phases `light_intro`, `light_count`, `lightning`, `light_done` map to explicit
  `LIGHTNING_*` client states and fit the existing phase column. The active
  deadline equals the scheduled countdown end plus duration, even if polling is
  delayed. The server rejects answers at/after the deadline.
- Existing `lq_answers` rows store each Lightning Round answer with question key
  `-1 - original_question_index`, keeping them distinct from normal answers under
  the existing primary key. Progress is derived from these persisted answers.
  The room row lock serializes submissions, retries and completion. Accepted
  submissions return the next participant state in the same transaction; older
  polling responses cannot move the browser back to an earlier question.
- Correct Lightning Round answers earn 1,000 points and incorrect answers zero,
  using the existing correctness grader. There is no speed bonus in this round.
  The normal speed-scoring mode remains unchanged. Existing leaderboard
  sums include both sets of answers, and team scores are averages of individual
  totals with unchanged assignments. No additional Lightning Round table or
  database migration is required.
- Participant images are an explicit exception to normal host-only media during
  this round. Only the participant's current image is authorized; future images,
  correct answers and question order are not sent. LaTeX, code and existing
  question types are preserved. Videos remain absent on participant devices;
  video-based questions therefore rely on recall from the normal round.

Validation: `php tests/lightning.php`, `node tests/lightning-browser.cjs`, plus
existing normal-game and team regressions. The browser suite uses separate host
and participant contexts, overlapping duplicate HTTP requests, refresh, all-done
and timed completion. Tests use the local SQLite fixture; production MySQL row
locking follows the existing design but is not load-tested here. Independent
random orders may occasionally coincide, particularly in short quizzes.

## Folders and subfolders

The teacher library has **Ny mappe**, clickable folders and a breadcrumb path.
Open a folder to create subfolders or save a new quiz directly inside it. Use
**Flytt** on a quiz to choose its folder or return it to the top level. Inside a
folder, use **Gi mappen nytt navn**, **Flytt mappe**, or **Slett mappe**. Deleting a
folder moves its quizzes and direct subfolders to its parent; it never deletes
quiz content. Quiz edits, share links and running games are independent of moves.

Organization is private to each signed-in teacher. One `lq_library` record per
teacher stores the folder tree and quiz assignments. The new table is created
additively on first library access in the **existing database**, without changes
to existing quiz tables or a manual deployment step. The database user needs
CREATE permission for this first use. Folder mutations lock the teacher's record;
quiz creation in a folder is atomic. Invalid parents, cross-owner access and
folder cycles are rejected. Up to 500 folders per teacher; names are limited to
120 UTF-8 bytes. Legacy quizzes start at the library's top level.

`php tests/folders.php` checks migration, ownership, nesting, moves and safe
removal. `tests/folders-browser.cjs` covers the library UI and new quiz saving,
including mobile/dark mode, CSRF and account-free guest restrictions.

## Participant results

After a question, participants see the correct answers and their own points,
including zero when they did not answer. Typed questions list accepted answers.
Only the teacher sees answer-distribution charts and statistics; participant
state responses omit the distribution. The separate leaderboard is unchanged.
`tests/results-browser.cjs` checks these screens for all three question types.

## Question images and videos

During questions and results, the host's image or video scales to the space remaining after
question text, controls and answer alternatives. The full image or 16:9 video stays visible
without cropping, and resizing the window recalculates the fit. Short landscape
screens put the image beside the alternatives and use compact controls. Results
reserve a separate scrollable statistics section so charts do not displace the
image or answers. Other
media can scroll within the media area; exceptionally long question/answer text
retains scrolling rather than being cut off. Participants see current-question images in every mode, including results. On phones their answers stack vertically; long answers scroll horizontally without soft-wrapping.
`tests/video-fit-browser.cjs` checks video fitting and playback controls using a
mock YouTube API. `tests/image-fit-browser.cjs` checks portrait, landscape and square images across
projector, desktop, tablet and phone sizes.

## Light and dark themes

Use **Mørk modus / Lys modus** in the site header or game dialog to switch themes.
The site initially follows the device's color preference. A manual selection is
saved in that browser and survives refresh/navigation, with changes synced across
tabs. Teachers and participants choose independently. If browser storage is
unavailable, switching still works for the current page. Both themes cover the
quiz editor, questions, results, team cards and leaderboards; images, QR codes and
videos keep their original colors. `tests/theme-browser.cjs` checks theme switching,
persistence, game dialogs, editor colors, mobile width and unavailable storage.

## Share a quiz with another teacher

In **Mine quizer**, choose **Del quiz**, then **Kopier lenke**. Anyone with that
link can select **Start spill for min klasse** without signing in. Each start
creates an independent, six-hour game with its own PIN, participants, scores and
individual/team settings. Guests can host but cannot edit, delete or reshare the
source through the owner APIs. They can forward the link they received.

The link uses the latest saved version. Started games keep a snapshot, so later
edits do not change an ongoing class. **Slå av deling** invalidates the link for
new starts; ongoing games continue. Sharing again creates a new key. Deleting
the source quiz also disables its link. The original owner retains access to
rooms created from their quiz in the recent-games list.

Share keys use 256 random bits and are carried in the URL fragment, then a request
header/body, rather than in request URLs. Every guest room has a separate host
credential, stored in that tab's sessionStorage and hashed in its room snapshot.
Keep the hosting tab open; refresh works, but the room URL alone cannot recover
guest control in another browser. Student URLs/PINs do not contain host access.
Host authorization is checked for state, control and room media; CSRF checks
remain mandatory for mutations. Credentials are not returned in game state.
Sharing metadata uses existing JSON columns in the same database: no new table,
account or database migration is required. Deployment includes `sharing.php`.

Validation: `php tests/sharing.php` extends the backend checks; run
`node tests/sharing-browser.cjs` against a disposable `prepare-local.py` fixture
with the same Playwright environment variables as the other browser tests.

## Late arrivals and the teacher game code

The teacher sees a prominent **Gå til quiz.munchboka.no** link and **Spillkode …** banner in every game
window, including questions, countdowns, race progress, results and the final
screen. Students can enter the code on the quiz homepage. The lobby shows the
joining code and QR code before the game settings.

Late individual players join the current regular question immediately, start a
fresh independent Race attempt, or receive their own Lightning order with only
the existing time remaining. Joining does not extend timers or reset anyone's
progress. Late team players wait on a dedicated lobby screen until the next game;
existing teams and cyclic turn orders never change mid-game. Waiting players
cannot answer and do not count toward completion or current leaderboards.
Joining after a game has ended also places the player in the waiting lobby.

Waiting membership is stored in the existing room JSON. **Spill igjen med samme
spillere** admits everyone back into the lobby; the next start includes waiting
players in the normal team allocation. Reconnection is idempotent, and the existing
60-player room limit includes waiting players. No schema migration is required.

`php tests/late-join.php` and `node tests/late-join-browser.cjs` (fixture port 8792)
cover individual/team behavior across regular quiz, Race and Lightning, completion
counts, unchanged timers/teams, reconnects, visible teacher codes and replay entry.

## Play again with the same lobby

After the final screen (or the completed Race/Lightning results), the host can
choose **Spill igjen med samme spillere**. Everyone returns to the lobby with the
same room, PIN, nicknames and participant/host credentials. The current game mode,
team-size preference and Lightning settings stay selected. Start automatically
saves and applies any changed lobby settings. Randomized teams are allocated afresh at the next start.

Replay clears previous answers, scores, race attempts/winner and Lightning orders.
It reuses the room's original quiz snapshot and extends the room expiry to six
hours from replay. Previous results are replaced, not archived. Only the host can
restart, and only after completion. Restart runs inside the existing room lock;
room versions reject duplicate host requests. A persisted run counter accompanies
all answer requests, preventing old regular, Lightning or Race submissions from
being counted in a later game. Participant polling continues on the final screen
so players return to the lobby automatically, without rejoining or refreshing.

`php tests/replay.php` checks retained players/settings, cleared scores/progress,
mode switches, stale requests, repeated replay and shared-host access.
`node tests/replay-browser.cjs` exercises the same connected browser sessions
across repeated normal games, cooperative Race and Lightning Round (fixture port
8795 by default).

## Quiz Race

In the lobby, select **Spilltype → Quiz Race**, choose individual play or randomized
teams, then start. Start saves changed settings atomically; the separate save
button remains available. Regular quiz remains the default. Race replaces the
normal question lifecycle for that session; Lightning Round and point scoring do
not run in a race. Existing team allocation and maximum team size are unchanged.

The initial shared three-second countdown leads to `RACE_ACTIVE`. There are no
question timers or intermediate results. Each individual or team must answer every
question correctly in one attempt. Correct answers advance; incorrect answers
reset progress and shuffle all questions again. Shuffles are independent and may
coincidentally repeat a previous order. First completion ends the race for everyone,
shows the winner and progress board, and lets the host finish the game.

Cooperative teams have one shared order/progress/attempt, and the existing team
member list defines a fixed cyclic turn order. Only the active member receives the
question and can submit. Teammates see whose turn it is. Active position is
`(start + progress) % teamSize`; failure advances `start` by exactly one, resets
progress, and increments the zero-based attempt. The interface displays attempts
starting at one. Reset messages name the next starter and disappear after six
seconds without delaying answers. No votes or independent team-member scores are
used in this mode.

`private/livequiz/race.php` persists competitors, shuffled orders, progress,
attempts, starting positions, revisions, update/reset timestamps, completion times
and the winner in the existing room JSON snapshot. No new tables or database are
required. `race-answer` validates the participant, active member, attempt, revision
and question while holding the existing room transaction/row lock. Repeated or
stale submissions are rejected without changing progress or rotating twice. The
first final correct answer processed under that lock commits the sole winner;
later submissions are rejected. It reuses answer grading (including typed-answer
normalization), without adding points to ordinary quiz answer records.

Submission responses include immediate updated state and the next question when
it is still that participant's turn. Other teammates and the teacher synchronize
through existing polling. Client rendering uses the competitor's revision, so
other competitors cannot erase a partially entered answer. Refreshing restores the
same attempt and turn. Late individual racers start their own attempt immediately. Late team players
wait for the next game; existing player tokens can reconnect. Shared-link hosts can also run races without accounts.
The teacher sees a progress board; active participants receive code, math and
current-question images. YouTube videos are not replayed in this mode.

There is no automatic skip for a disconnected active teammate: the team waits for
that member to reconnect. The host can end an active race with **Avslutt spillet**.
Ending accepts a slightly stale progress version but checks the run identifier, so
ongoing answers cannot block the host and an old stop request cannot close a replay.
The current progress is retained without inventing a winner; all players stop and
the host can return everyone to the lobby. Rooms retain the existing
six-hour expiry. Winning order is server processing order, not client click time.
MySQL/InnoDB concurrent locking and classroom load require production verification;
local tests use SQLite and a single-worker PHP server.

Verification: `php tests/race.php` covers team sizes 2–5, starter wraparound,
failures by different members, fixed membership, independent competitors, hidden
answers/media access, retries/stale turns, reconnects, one-question/single-member
boundaries, shared hosting and terminal states. `node tests/race-browser.cjs`
checks individual/team flows, immediate responses, images, mobile layouts,
duplicate reset requests and competing winning submissions. Use the same fixture
and Playwright variables as below; its default port is 8796.

## Background music

The server discovers MP3, M4A, OGG and WAV files directly in `public/music/`
on each page load (case-insensitive extensions, arbitrary filenames). Hidden files,
subdirectories and symlinks are ignored. Reload the teacher page after changing
the collection. An empty collection disables music gracefully. Browser support
for the chosen audio format still applies. The host randomly selects a track
for each ordinary question and loops it from the beginning, starting at 25% volume
with a short fade-in. Independent selections can repeat a song on consecutive
questions. Music pauses during countdowns, results,
leaderboards, YouTube questions, expired timers and lost connections. The same
player keeps its selection and position when toggled or reconnected within a question.
Host controls allow
music to be switched off and volume adjusted; participants never create a player
or download the track. Start/Next primes playback; if the browser blocks autoplay,
use “Spill musikk”. Reloading resets the controls to their defaults. The existing
deployment script copies new tracks and removes obsolete supported audio files
from the deployed quiz music folder. Music also plays during the Lightning Round.

## Included

- Separate quiz email-code sign-in using the existing Osloskolen account records.
  Open `/?login=1`; students can join a session without accounts.
- Quiz library, creation, editing, automatic online saves and revision conflict
  checks. One to fifty questions, two to six choices, 5–600 second answer windows.
- One correct choice, multiple correct choices (exact set), sorting alternatives (exact order), or typed accepted
  answers (lowercase, all whitespace removed, and comma/dot decimal separators
  treated equally for numeric answers; no algebraic equivalence or tolerance).
- Text, safe LaTeX via existing local KaTeX assets, literal code blocks, uploaded
  images via existing private Jeopardy media storage, and automatically loaded YouTube
  embeds. Active questions request autoplay with the saved video audio settings; results do not restart playback.
  Each question can set “Start ved” as `1:30` or `90` seconds. Timestamped
  YouTube links populate this field automatically; an explicit field value wins.
  The offset is saved as `youtube_start` seconds (older questions default to zero)
  and applies to previews and live playback. Replay returns to that offset;
  pause/resume continues from the current position.
  A compact **Videovolum** slider (0–100%) and **Demp video** / **Slå på videolyd**
  button sit beside playback controls in previews and live games. First use starts
  at 50%; volume and mute are remembered in localStorage independently of quiz music.
  Settings are applied before playback and preserved through pause, replay and new
  questions. Moving the slider unmutes; zero volume remains silent. Storage failures
  do not block playback or changes for the current page. Class Battle teachers
  control their own browser's video audio. `tests/youtube.cjs` verifies API calls,
  persistence, mute/replay, slider bounds and mobile controls with a mocked API;
  it does not verify sound output from real YouTube. Deploy `public/youtube.js` and
  `public/app.css` for this change.
  Video fades in after four uninterrupted seconds in the YouTube PLAYING state,
  even when starting at a nonzero offset. Pausing or buffering resets this delay.
  Buffering, pause and end hide it immediately and reset the reveal timer. Pointer
  and keyboard interaction with the iframe are disabled; separate Play/Pause controls
  provide a fallback when audible autoplay is blocked. Removed players are destroyed.
  This is a best-effort timing workaround: YouTube offers no title-visibility event,
  and four seconds does not guarantee that titles/captions will be absent. Hiding
  playback is not compliant with YouTube's visible-player requirements.
  Captions are requested off, but YouTube may honor viewer preferences. YouTube no
  longer supports hiding titles, and subtitles burned into the video image cannot be removed. Code is displayed, not executed. YouTube is an external service; school
  network and video permissions determine actual playback. YouTube playback
  is host-only; participant state omits video IDs. Image downloads require an
  authorized host or a participant token with access to the current question. Participant screens never create a player,
  request YouTube resources or receive the video ID, including on results.
  Students hear the host’s speakers. The timer continues during videos.
- Separate six-digit PIN for each session, locally generated QR code, lobby,
  teacher-controlled questions, deadline, reveal, final scoreboard and recovery
  after refreshing the same student tab. Student tokens stay in sessionStorage;
  opening a different tab/device does not recover that player automatically.
- All newly saved quizzes and newly started games use speed scoring from 1000 at the
  start to zero at the deadline (500 halfway), rounded to the nearest integer.
  Formula: `round(1000 * (1 - elapsed / time_limit))`, clamped to 0–1000.
  A correct answer that rounds to zero still counts as correct in results.
  Only fully correct answers earn points; incorrect answers earn zero.
  Speed uses server processing time and the question deadline, never client timestamps.
  YouTube questions keep full points for the first four seconds from the server's
  question start. Afterwards the score decreases to zero at the existing deadline:
  `round(1000 * remaining / (time_limit - 4))`, clamped to 0–1000. A 30-second
  video question gives 1000 through second 4, 500 at second 17, and zero at 30.
  This grace period is not synchronized to actual host playback or buffering.
  Network delay and video time beyond the grace period count toward elapsed time.
  The editor no longer offers a scoring selector. Older quizzes also use speed
  scoring when starting a new game or switching quizzes. Already running rooms
  retain their scoring snapshot. Race, Quizlet-like and Lightning retain their
  own game-specific scoring rules. No database migration needed.
- Snapshot isolation: editing a quiz does not change already-created sessions.
- One poll per second per device (every 200 ms during the transition countdown), non-overlapping requests, retry backoff and
  visible connection status. Server deadlines and first-answer-wins semantics.
- Maximum 60 participants per room and six-hour room access. These are application
  limits, **not a measured hosting capacity guarantee**. New players may join an
  unfinished game and receive its current state; existing players may reconnect.

## Randomized team play

In the host lobby, select **Individuelt spill** (default) or **Tilfeldige lag**,
and set **Maks antall spillere per lag** (default 3, integer 2–60). Game type,
individual/team mode, team size and lightning settings save automatically after a
short pause. A status message confirms saving; Start also applies any pending
valid changes. Individual rooms follow
exactly the existing question/results/leaderboard/countdown flow.

For team rooms, **Fordel lag og start** locks the room and reads the current lobby
roster. `teams.php` computes `K = ceil(N / M)` and rejects an empty roster or
`floor(N / K) < M - 1`, leaving the lobby and settings intact. It uses an unbiased
Fisher–Yates shuffle (`random_int`) and deals players round-robin into K teams.
Teams receive random names from the 16 teams in [The Finals](https://www.thefinals.wiki/wiki/Gameplay#Teams), without repeats until the pool is exhausted.
Additional teams use numbered suffixes (for example, “The Retros 2”) to keep names unique.
Names are saved with the teams and shown in participant status, team overviews and leaderboards.
For N=13, M=3, the correct sizes are **[3,3,3,2,2]**; [3,2,2,2,2] totals only 11.

Settings and assignments live in the room's existing `content` JSON under `play`.
No schema migration, second database or new service is required. Old rooms without
this key default to individual mode. Assignment and the transition to
`TEAM_OVERVIEW` commit in one transaction, using the same room lock and version
checks as joining, answering and progression. A failed or duplicate start cannot
persist a partial assignment or reshuffle teams. Polling only reads assignments.

The host sees all team cards; participants see their own team. The host continues
from the overview into the synchronized three-second `COUNTDOWN`, then question 0.
Individual games also start with the same synchronized countdown before question 0.
The answer deadline and scoring timer begin after that countdown.
Subsequent lifecycle transitions are unchanged. Only the host may configure or
advance a room. Settings lock once assignments are made. New team participants wait for the next game after that point; existing browser
tokens reconnect to the same team.
Individual games still allow late joins. Disconnected players remain eligible,
but the question deadline always closes the question, so nobody blocks it forever.

Answers and points remain individual, including the speed-scoring mode
and video grace period already supported by the app. No new timing-based scoring
is introduced by teams. Charts still count each individual answer. The team
leaderboard averages authoritative cumulative member scores through `lq_team_average`;
it does not maintain a separate counter that retries could increment twice.
Scores accumulate across questions. Ties use team number ascending for a stable
order. All assigned members count in the average, including those who do not
answer or disconnect; late arrivals waiting for the next game do not count.
Equal average performance earns equal points regardless of team size. Cumulative averages are rounded once to the nearest whole point (halves round
up), and both ranking and display use that integer score. Team identities, members and personal membership are consistent
across polling and refreshes. Refresh existing tabs after deployment.

Team-specific tests: `php tests/teams.php` (also runs `core.php`) and
`node tests/teams-browser.cjs` against the disposable fixture below. The backend
suite covers all specified examples and every N=1–60/M=2–60 combination. The
browser suite uses one host and five independently authenticated participant tabs,
including a disconnected player. SQLite and the local PHP server do not establish
MySQL/InnoDB concurrency guarantees or classroom load capacity.

## cPanel deployment for quiz.munchboka.no

The quiz is a separate website with a host-only `__Host-livequiz` session cookie.
Jeopardy keeps its own cookie and login challenges. Both sites use `jp_users` and
exactly the same MySQL database and private database credentials.

1. Create `quiz.munchboka.no` with document root `/home/zebfxvix/public_html/quiz`
   and confirm AutoSSL covers it. No extra database is created.
2. In phpMyAdmin select the existing Jeopardy database. Import
   `private/livequiz/schema.sql`: additive `CREATE TABLE IF NOT EXISTS` for
   `lq_quizzes`, `lq_rooms`, `lq_players`, `lq_answers`, and `lq_login`.
3. Build `quiz-subdomain.zip` with `python3 package.py`. Upload it to the account
   home directory, **outside public_html**, and extract to `/home/zebfxvix`.
   It contains `public_html/quiz/*` and `jeopardy-private/livequiz/*` only.
4. Existing `jeopardy-private/database.php`, `app.php`, and `schema.sql` are not
   included or overwritten. The new private app requires the existing `app.php`.
5. Open `https://quiz.munchboka.no/?login=1`. Sign in with an Osloskolen email.
   Quiz emails use the existing verified `noreply@jeopardy.munchboka.no` sender,
   but the subject, body and login link identify Munchboka Livequiz. Quiz challenges
   use `lq_login`; accounts and the global email budget are shared with Jeopardy.
6. Test a small class before expanding. MySQL concurrency and hosting capacity
   must be checked on the real server. A class of 30 polls about 30 times/second.

The public code expects `/home/zebfxvix/jeopardy-private/livequiz/app.php`.
For a different hosting account update that path before packaging. No credentials,
tests or test login are included. KaTeX and math rendering are bundled locally.

Rollback: remove the two new quiz directories. The original Jeopardy files remain
unchanged. New tables may remain pending a retention decision; no destructive
rollback script is provided.

## Automated deployment

`deployment/deploy.sh` pulls `main` from the public GitHub repository and copies
Livequiz and Jeopardy into `~/public_html/quiz`, `~/jeopardy-private/livequiz`,
`~/public_html/jeopardy` and `~/jeopardy-private`. It never deletes files and
does nothing when the commit is unchanged. No terminal is needed; the only
setup is one cPanel → Cron Jobs entry, every 5 minutes, that always runs the
latest script from `main`:

```sh
curl -fsSL https://raw.githubusercontent.com/reneaas/munchboka-edutools/main/deployment/deploy.sh | /bin/bash >> $HOME/deploy.log 2>&1
```

The first run deploys immediately. Check `~/deploy.log` in File Manager for
`deployed <commit>` or an error. Anyone who can push to `main` controls what the
server runs, as with any deployment. `package.py` remains a manual fallback.

## Data, access and limits

Owner checks and CSRF protect teacher actions. Student tokens are 256-bit random
secrets; the database stores only their SHA-256 hashes. A room PIN permits joining,
not hosting or fetching the answer key. Only the current question is exposed;
answers/grades are withheld until the question ends or the teacher finishes the game.
Room-scoped image access checks the current question and original ownership.
Answers and room transitions share a room row lock. Duplicate answer retries
acknowledge the first answer without changing its score. Timer expiry closes
submissions server-side. The server reveals the answer automatically when the
timer runs out or every participant has answered. The last accepted answer checks
this inside the same transaction; any authenticated poller also checks deadlines,
so an inactive host tab does not stop the game. The teacher can still reveal early
with "Vis fasit nå".

### Synchronized lifecycle

The server returns a canonical `state` and a monotonically increasing `version`.
Existing short `phase` values remain in the database and API for stored-room
compatibility:

| State | Stored phase | Transition |
| --- | --- | --- |
| `LOBBY` | `lobby` | Host starts the first countdown (or team overview) |
| `QUESTION_ACTIVE` | `question` | All participants answered, deadline, or host reveal |
| `QUESTION_RESULTS` | `reveal` | Host selects "Vis leaderboard" |
| `LEADERBOARD` | `leaderboard` | Host selects "Neste spørsmål" or final results |
| `COUNTDOWN` | `countdown` | Server countdown deadline starts the next question |
| `QUIZ_FINISHED` | `finished` | Terminal state |

Every manual transition checks owner, CSRF, current version and allowed source
state. Stale/repeated controls return an error without advancing again. Room locks
serialize controls, answers, joins and state snapshots. Scores still come solely
from the persisted answers using the room’s scoring snapshot; wrong answers always earn zero.

All clients show centered dialogs with blurred backdrops. Four-choice questions
use a 2 x 2 grid; existing two-to-six-choice, multi-answer and text questions are
preserved. Participants select cards and confirm with "Send svar"; the inputs lock
while submitting and after acknowledgement. Results include the original question,
correct alternatives and server-derived counts, including zero-count alternatives.
Text questions show accepted answers and right/wrong/unanswered counts. Everyone
sees the full ranked leaderboard; only the host sees progression buttons.

`countdown_end`, `deadline` and `now` are Unix seconds (possibly fractional) in the
API. The countdown lasts three seconds; clients display its remaining time, never
advance the game locally. After expiry, the next authorized poll starts the next
question with its deadline anchored to the countdown end. If all clients go away,
reconnecting catches up to that deadline, not a restarted timer. Observed state
changes are subject to network/polling latency, not frame-perfect broadcasts.

All active room participants are eligible, including late individual joins during
an active question. Team arrivals waiting for the next game are not eligible. Disconnected players stay in the roster and retain scores; they
can delay all-answered completion only until the existing question deadline
(5–600 seconds). There is no heartbeat-based removal or connection-based scoring.

No SQL migration is required. The existing BIGINT deadline column accepts precise
millisecond deadlines for new countdowns/subsequent questions; legacy second-based
deadlines are still recognized. Saved quizzes, answers and room snapshots are not
rewritten. Refresh already-open browser tabs after deploying the PHP and JS update
so they stop using the old host-local leaderboard/countdown controls.

The current auth system treats every verified Osloskolen account alike, so both
teachers and students with those accounts can author/host. There is no staff-role
directory. Participants see nicknames and scores at reveal/end. Encourage aliases.

This is a classroom proof of concept, not a production-scale launch. Join attempts
are throttled per PHP session (two seconds), not globally or per IP; hostile clients
can evade this. There is no moderation, player removal, result export, session
resume across devices, deletion UI, automatic cleanup, or offline draft recovery.
Expiry blocks access but **does not delete** quizzes, participants, answers or
images. Removed images remain under Jeopardy's existing retention behavior and
50 MiB account quota. Agree retention/deletion and privacy arrangements before
wider use. Quizzes retain only their latest saved version; running rooms retain
snapshots. Quiz sign-in uses the existing PHP mail transport and verified sender; joining a game does not collect student email addresses.

## Verification (2026-10-22)

- 96 backend checks passed under PHP 8.5.12 with an isolated SQLite database,
  including state sequencing, deadlines, retry safety and unchanged scoring.
- Browser flows passed with a host and up to three simulated participants:
  all-answered, timeout with a disconnected player, zero-count bars, late joins,
  results/leaderboard/countdown refresh, duplicate progression, simultaneous and
  duplicate answers, shared countdown deadlines and final results.
- Existing authoring, media/math/code, all three answer types, CSRF and teacher
  authorization checks passed. Desktop/mobile dialogs were visually inspected.
- MySQL/InnoDB concurrency, PHP 8.4 deployment, classroom load and real network
  behavior remain unverified locally. SQLite and the single-worker PHP fixture
  cannot establish production concurrent-locking behavior.
- Detailed evidence: [tests/runtime-validation-report.md](tests/runtime-validation-report.md).

## Tests and local fixture

`php tests/core.php` runs backend integration checks against SQLite, removing
MySQL's `FOR UPDATE` clause in a test-only PDO subclass. It covers validation,
ownership, revisions, snapshots, hidden answers/scores, participant credentials,
join/answer retries, deadlines, full-game scoring and media scoping. It does not
prove MySQL locking under concurrent load.

For an isolated browser fixture (requires PHP 8.4 with PDO SQLite, Fileinfo and
image metadata support, Python 3, Node and Playwright):

```sh
python3 tests/prepare-local.py /private/tmp/livequiz-browser
php /private/tmp/livequiz-browser/setup.php
LIVEQUIZ_LOCAL=1 LIVEQUIZ_PRIVATE=/private/tmp/livequiz-browser/private/livequiz/app.php php -S 127.0.0.1:8765 -t /private/tmp/livequiz-browser/public
```

In another terminal run `node tests/browser.cjs` with Playwright resolvable, or set
`PLAYWRIGHT_MODULE` to its installed module path. `CHROMIUM_PATH` optionally selects
an existing browser executable. The fixture uses an isolated database and a
**test-only login page**. Never upload the fixture or tests to hosting.

`node tests/youtube.cjs` uses the same fixture and environment options to check
four-second reveal timing, blocked autoplay, buffering, pause/end, errors and
player cleanup. Both browser suites mock the external YouTube API; they do not
verify actual media playback, title timing or YouTube policy compliance.

The browser test creates a quiz, uploads an image, checks math/code display,
generates PIN/QR, joins through a separate mobile-sized browser context, answers,
refreshes, reveals and verifies the final score. YouTube embedding is checked
with a locally intercepted frame; it does not verify external video playback.

## Third-party assets

`public/vendor/qrcode.js`: qrcode-generator 1.4.4 by Kazuhiko Arase,
MIT license bundled in `vendor/LICENSE`, obtained from the version-pinned npm
package via jsDelivr. Upstream: https://github.com/kazuhikoarase/qrcode-generator.
No external QR service receives the join URL. KaTeX and math rendering are loaded
from the quiz domain's own bundled local files.

`public/vendor/codemirror/`: CodeMirror 5.65.2 core and Python mode, MIT license
bundled in `vendor/codemirror/LICENSE`, same version already used by the
`interactive-code` directive elsewhere in this project. `code.js` wires it into
the question editor's code field (syntax highlighting, auto-indent) and question
display (read-only, same highlighting). Code is never executed, only displayed.

Lobby start regression checks: `php tests/start-settings.php` and
`node tests/start-settings-browser.cjs` (fixture port 8794) cover direct starts
with edited settings, all game/team combinations, invalid fields, replay changes,
autosave persistence after reload, changes during a pending save,
and automatic save immediately followed by Start. Control responses return the
current authoritative state so Start does not depend on a later polling update.

`php tests/race-finish.php` and `node tests/race-finish-browser.cjs` (fixture port
8793) verify early termination, host authorization, rejection of subsequent
answers and old-run stop requests, and a deliberately stale host progress view
in individual and cooperative team races.

Teacher question and answer-reveal dialogs enlarge proportionally on large displays,
using a 900 × 700 reference canvas constrained by both viewport dimensions. Text,
code, mathematics and answer cards scale together, while media keeps its aspect
ratio and host controls keep their normal size. Resizing the window updates the
scale immediately; desktop participants use the same scaling, while smaller screens retain their responsive
layout. Browser layout checks cover screens through 2560 × 1440 and ultrawide displays.


## Optional password accounts

The login page offers email one-time codes and reusable email/password login.
Registration and forgotten-password recovery both verify an email code first,
then allow setting a password within ten minutes. Existing verified accounts can
set a password from **Min konto**. Both methods resolve to the same `jp_users.id`,
so quizzes, folders and ownership remain intact. The existing `@osloskolen.no`
restriction remains. Jeopardy's login flow is unchanged.

Passwords are never stored as plaintext or reversible encryption. PHP uses
Argon2id when available and its default bcrypt implementation otherwise, with
random salts, verification through `password_verify`, and rehashing on login.
New passwords require at least 15 characters, with a 1024-byte input limit;
bcrypt-only hosts additionally enforce 72 bytes rather than silently truncating.
Emails remain in the existing shared account records for lookup and delivery;
this change does not encrypt or replace those records.

New `lq_credentials` and `lq_auth_limits` tables are created lazily in the existing
database, following the library's additive migration pattern. No manual migration
or extra database is required. Credential versions revoke previous Quiz sessions
when a password is set or reset. Email verification is required again for another
password change. Login attempts are limited to ten per email and fifty per source
IP per fifteen minutes, across browser sessions; invalid credentials use a generic
error. Existing CSRF, secure session cookies and email-code limits remain in force.

Validation: `php deployment/livequiz/tests/passwords.php` covers hashing, fresh
email proof, ownership, password replacement, OTP compatibility and throttling.
`tests/accounts-browser.cjs` runs against a disposable `prepare-local.py` fixture;
it stubs email delivery via a local-only helper and exercises the real verification,
registration, login and recovery endpoints. It does not test actual mail delivery.


## Game history retention

Automatic cleanup retains the five most recently completed game rooms per quiz
owner, across regular quiz, Quiz Race, Lightning Round and shared-link hosting.
Older rooms and their participant/answer records are deleted together in a
transaction. Unfinished rooms are deleted only once their six-hour lifetime has
expired. Saved quizzes, accounts, folders, uploaded images and music are untouched.

The existing deployment cron runs `private/livequiz/cleanup.php` after deploying
and on every subsequent run even when no new commit exists. Creating an ordinary
hosted room also prunes that owner's history. Cleanup therefore does not depend on
teachers visiting the site, and may lag completion until the next cron run.
Recent finished lobbies retain replay support until their normal expiry; keeping
a history record does not extend the game code's lifetime or add a history viewer.
Replays reuse the same room rather than accumulating separate history records.
Legacy rooms are ordered by their expiry-derived age; new completions record their
actual completion time. `tests/history.php` verifies retention, owner isolation,
expired rooms, unchanged quizzes/media and transactional rollback.


## Public quiz search and privacy

**Finn quizer** opens a title search for public quizzes without requiring login.
Search returns only quiz ID, title and question count, with twenty results per page.
Visitors can open a quiz and host their own game using the existing session-scoped
host-token mechanism. Signed-in visitors can use the same flow. Quiz authors keep
ownership; guest hosting does not grant permission to edit or delete the original.

Quizzes are public by default, including existing quizzes without a visibility
field. The editor's **Privat – bare jeg kan starte nye spill** checkbox takes effect
on save. Private quizzes disappear from search and reject public detail/start
requests. Saving a quiz as private also revokes its explicit sharing link; sharing
cannot be enabled until the quiz is public again. Republishing does not restore
old share keys. Previously started games keep their independent snapshots and
continue working. **Mine quizer** displays each quiz's visibility.

Visibility is stored in existing quiz JSON, so no schema migration is needed.
Old editor clients that omit the new flag cannot silently make an already private
quiz public. Public room creation rechecks visibility while locking the quiz,
uses CSRF protection and the existing guest-start cooldown, and never publishes
owner emails, sharing keys or the answer set in search results. Public quizzes
can naturally be viewed by starting a game as its host.

Tests: `tests/discovery.php` covers filtering, metadata, pagination, privacy,
revocation, ownership and guest tokens; `tests/discovery-browser.cjs` covers editor
defaults and toggles, signed-in/anonymous search, guest hosting, refresh, CSRF and
continuing games after a quiz becomes private.


## Editable quiz copies

Public quiz pages and shared-link pages offer **Lag en redigerbar kopi** for
signed-in users. Visitors without an account can log in with a one-time code or
password and return to the source page, including its share key when applicable.
Saving/editing copies requires an account; guest hosting still needs no account.
The existing Osloskolen account restriction is unchanged.

Copies appear in the new owner's library and open immediately in the editor.
They have a new ID, revision 1, a `(kopi)` title suffix and the usual public default.
Questions, correct answers, scoring, code, mathematics, images and YouTube IDs are
preserved. Share keys and internal metadata are discarded. Source editing,
privatization or deletion never changes an existing copy.

Image ownership is enforced by copying each distinct image into the recipient's
existing media storage, once per copied quiz. Copies within the same account reuse
its image records. Cross-account copies count toward the same 50 MB image quota
as uploads; quiz and media inserts are atomic, with the same account lock used by
uploads. No source bytes or ownership identifiers are accepted from the client.
A private source, a revoked shared link or a deleted source cannot create a new
copy; permissions are checked again under the source quiz lock at copy time.

Validation: `tests/copy.php` covers ownership, source isolation, image duplication,
quota rollback, source privacy/deletion and sharing revocation.
`tests/copy-browser.cjs` covers anonymous login-return navigation, public and shared
copying, editable persisted copies, image loading and CSRF protection.


Question editor cards can be collapsed with **Skjul detaljer** and reopened with
**Utvid**. Collapsed cards retain the full question text (including rendered math)
and question number, while hiding answer options, media, code and editing controls.
New questions start expanded. Collapsed state follows a question when reordered
and survives editor redraws within the page, without changing saved quiz content.
The keyboard-accessible buttons expose their expanded state; code editors refresh
when reopened. `tests/reorder-browser.cjs` checks collapse, keyboard expansion,
unsaved text preservation and collapsed-state preservation during reordering.


## Whole-quiz preview

Use **Forhåndsvis hele quizen** in the editor to browse a snapshot of the current
quiz, including unsaved edits. **Forhåndsvis** in Mine quizer opens the saved version.
Previous/next buttons and a question selector provide manual navigation; **Vis
fasit** optionally reveals correct choices or accepted typed answers. Preview
uses the normal question, code, math, image and video renderers without creating a
room, polling game state, running a countdown or changing the saved quiz. Videos
start only when explicitly played and are removed when leaving the question.
Close the preview or press Escape to return to editing. Browser coverage is in
`tests/preview-browser.cjs`, including zero gameplay requests and unchanged drafts.

Public quiz pages also offer **Forhåndsvis** without login or creating a game. Images are scoped to the public quiz; making the quiz private or deleting it blocks subsequent preview and image requests.

### Image storage optimization

Shared Jeopardy/Livequiz uploads now apply lossless PNG compression before the 50 MB account quota is checked. Opaque 8-bit PNGs without metadata can become lossless WebP when GD supports it; other PNGs retain transparency and metadata through lossless PNG recompression. Only smaller results are stored. Dimensions stay unchanged; JPEG, WebP and animated PNG uploads are preserved. Large images skip expensive conversion (4 megapixels for GD, 32 MB decompression bound). Without GD/WebP, PNG recompression still works.

Repeated identical optimized uploads by the same account reuse the existing image ID. Cross-account ownership remains separate. Existing duplicate records are retained because saved quizzes, revisions and active games may reference them.

The deployment cron runs private `optimize-images.php`, processing up to ten existing PNGs per invocation. It keeps original image IDs, updates byte size/MIME together and logs bytes saved. Progress is stored in `.image-optimization-v1` beside the private application; a file lock prevents overlapping runs. Remove that cursor file to deliberately rescan. This reduces stored image bytes but does not necessarily shrink the physical MySQL tablespace or hosting usage immediately. No image records or originals' question references are deleted.

### Quizlet-like team mode

Choose **Quizlet-like** under **Spilltype** in the host lobby. This mode forces randomized teams and uses the existing team allocation algorithm. It supports single- and multiple-correct-answer choice questions and typed answers, including mixed quizzes. Team size is independent of the number of answer choices, up to the normal limit of 60 members per team. A four-person team can play True/False questions.

Each team advances independently through a randomized question order. All teammates see the same current question and image. On choice questions, each receives only their assigned alternatives. Alternatives are partitioned randomly and evenly: every choice appears once across the team. If there are fewer choices than members, some members receive none and see a message asking them to help discuss the answer; their submit button is disabled. Assignments are reshuffled for subsequent questions and attempts. Correct choices are spread across different members wherever possible. The distribution is persisted until the question is completed or a wrong answer resets the attempt; partial correct submissions, polling and reconnecting do not reshuffle it. Select a choice and press Enter or **Send svar**.

On multiple-answer questions a banner asks teammates to collaborate. Members can submit one or several of their own correct choices; accepted choices are marked **Sendt ✓** and cannot be submitted again. The team advances only when every correct choice has been collected. Simultaneous contributions from different teammates are accepted against the same question revision, and unsent selections survive teammate updates. An incorrect choice clears partial answers and resets the team to zero with a new question order and new choice distribution. On typed questions everyone gets an answer field. The first server-accepted correct submission advances the whole team; a wrong submission resets it. Matching reuses the standard case/whitespace/decimal normalization. Later submissions targeting the resolved question are rejected as stale, even if another teammate typed them concurrently. The first team through all questions wins. The host sees team progress bars and can end the game or restart with the same lobby. Late arrivals wait until the next game. No timed scoring, lightning phase or rotating answerer applies.

The server returns only the requesting member's choices, maps local indices back to persisted assignments, and validates room/run/attempt/question/revision under the existing room lock. Duplicate or simultaneous stale teammate submissions cannot advance/reset the same turn twice. Uses the existing race lifecycle and HTTP polling without schema changes.

Validation: `php deployment/livequiz/tests/quizlet-multi.php`, `tests/quizlet-browser.cjs` and `tests/quizlet-multi-browser.cjs` cover allocation, hidden choices, progress/reset, stale requests, media access, late joining, replay, team-only setup, mobile selection and Enter submission.

Typed-answer validation: `php deployment/livequiz/tests/quizlet-text.php` covers mixed and text-only quizzes, resets, shared progression, normalization, media access and stale submissions; `tests/quizlet-text-browser.cjs` exercises all teammates’ inputs, Enter submission, refresh and replay.


## Sorting alternatives

Select **Sorter alternativene** under **Svartype**. Add 2–6 alternatives and use
**Flytt alternativ … opp/ned** to set their correct order from top to bottom.
Participants see a shuffled, numbered list and can drag alternatives into place
by dragging anywhere on a card with a mouse or touch. A numbered drop placeholder opens at the destination while surrounding cards
slide aside. A brief highlight confirms placement; reduced-motion preferences
disable movement animations. Long
lists scroll while dragging near the edge. Participant ordering uses drag-and-drop
only. Choose **Send svar** to submit the order. The complete order must match; there is
no partial credit. Fixed/speed scoring follows the normal quiz rules.

Sorting works in regular individual/team games, lightning rounds, Quiz Race,
and Quizlet-like mode. In Quizlet-like mode each teammate receives the full list;
the first accepted correct ordering advances the team, and a wrong ordering
resets it. Sorting questions do not limit team size by their number of items.
Solutions show the correct numbered order, and host statistics count complete
correct/incorrect submissions rather than selections of individual alternatives.

Validation: `php tests/sorting.php` covers exact-order validation and scoring,
solution secrecy, persisted answers, regular/race/Quizlet/lightning integration,
and stale submissions. `node tests/sorting-browser.cjs` covers editor ordering,
save/reload, mouse/touch dragging, cancellation, drag-only participant ordering, submission and results.

## Switch quiz while keeping the lobby

The room owner can choose **Bytt quiz, behold lobbyen** in the lobby or on the
finished-game screen, then select a saved quiz from their library. To switch
mid-game, first use **Avslutt spillet**. The room URL, PIN, QR destination, player
names and participant tokens stay unchanged; connected players automatically
return to the lobby and can continue without joining again.

The selected quiz is copied into a fresh room snapshot. Previous answers, scores,
waiting status and game-mode settings are reset. Team assignments are also reset
unless **Behold eksisterende lag** is selected. The next quiz
starts as a regular game (team mode when retaining teams, otherwise individual),
with speed scoring; the host can
change the settings before starting. Switching extends the room lifetime by six
hours and increments the run ID so old submissions cannot affect the next quiz.
Only the room owner can switch, and only to a quiz in their own library. Guest
host links do not grant access to the owner's saved quizzes.

Validation: `php tests/switch-quiz.php` covers allowed phases, ownership, missing
quizzes, transactional failure, player/token/PIN retention, score reset, stale
requests and new-quiz media access. `node tests/switch-quiz-browser.cjs` covers
cancellation, switching from a finished game or lobby, connected participants,
refresh and playing the next quiz.

## Lobby music

The host lobby has a separate **Lobbymusikk: av/på** toggle and volume slider.
It starts **off** on each page load. Enabling it plays a random audio file from
`public/lobby_music/`; whenever a track ends, another is selected randomly,
avoiding an immediate repeat when more than one track is available. A single
track repeats. Supported formats are MP3, M4A, OGG and WAV, discovered when the
page loads, just like the question-music catalog.

Lobby audio pauses outside the lobby and while disconnected. Its enabled state
is retained when returning to the lobby in the same page (including replay and
switching quizzes), but reload starts with it off again. Question music and
its volume/toggle remain independent. Audio plays on the host device only.
The normal deployment archive includes the lobby music folder automatically.

Validation: `node tests/music.cjs` covers both players' lifecycle and random
selection. `node tests/lobby-music-browser.cjs` verifies actual audio playback,
track transitions, default-off behavior, controls and lobby/game transitions.

## Lobby player cards and removal

The host's **I lobbyen** section displays a responsive grid of compact player
cards. Clicking a card asks for confirmation before removing that specific
player; duplicate nicknames are distinguished internally by player ID. The grid
is kept stable during unchanged polling so focus and clicks are not interrupted.
The player counter and roster update immediately after removal.

Removal is host-only and lobby-only, under the room lock and run/version checks.
The removed session sees **Du er fjernet fra spillet** and stops polling. Its
old token cannot access questions, submit answers, or rejoin the same room;
this also persists through replay and switching quizzes. This is session
removal, not an identity ban: someone using a new session can join again with
the public PIN. No database migration is needed.

Validation: `php tests/kick-player.php` covers authorization, room isolation,
duplicate names, stale requests, token revocation and quiz switching.
`node tests/kick-player-browser.cjs` checks the grid, confirmation/cancellation,
count updates, removal messaging/reload and continued play by remaining players.

## Private lightning-round results

After the lightning round ends, each participating player sees **Ditt resultat i
lynrunden** on their own screen: correct answers out of the round's total, plus
wrong and unanswered counts. The summary counts only that player's lightning
answers, not their regular-round points or their team's results. It remains
visible after refresh and when the host advances to final results, and clears
when a new game begins. The authenticated participant receives only their own
summary; host responses do not include it. Existing leaderboards remain unchanged.

Validation: `php tests/lightning-personal.php` covers different personal outcomes,
timeout/nonresponses, individual/team play, privacy, refresh, final results and
replay. `node tests/lightning-browser.cjs` checks participant-only display across
round completion, refresh and final results.


## Keep teams between games

After a team game finishes, **Spill igjen med samme lag** returns everyone to the
lobby with the same team IDs, names and members, while clearing scores. The
existing **Spill igjen med samme spillere** action still resets assignments.
When switching quizzes, **Behold eksisterende lag** is offered and selected by
default if teams exist. Uncheck it to start the new quiz without those teams.

In the lobby, **Behold eksisterende lag** controls reuse at the next start.
Changing between regular quiz, Quiz Race and Quizlet-like preserves these
assignments when reuse is selected. Temporarily selecting individual play does
not discard the saved teams. **Start med samme lag** opens the team overview
without reshuffling existing members. Disconnected players keep their place;
kicked players are removed. New lobby arrivals fill the smallest team with room,
or form a new team if necessary. Existing players never move to balance teams.
Empty teams are dropped; preserved teams may therefore be smaller than the
minimum used for a fresh random allocation.

If an existing team exceeds the selected maximum or Quizlet-like choice limit,
the change is rejected. Increase the maximum, choose a compatible mode/quiz, or
uncheck retention to create new teams. No score or answer history carries over.

Validation: `php tests/retain-teams.php` and `node tests/retain-teams-browser.cjs`
cover preserved identities/membership, replay, quiz/mode changes, refresh,
new/kicked players, incompatible size limits and opting out of retention.
