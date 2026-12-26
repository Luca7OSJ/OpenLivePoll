# OpenLivePoll

An open-source classroom and workshop tool for live presentations. Hosts prepare slides, run a session and display it in a separate projector window. Participants join via QR code, link or room code in a mobile browser. The interface is currently in German.

- Text slides, polls with one or more answers, word clouds and open-text responses
- Word clouds mix colors, directions and positions, adapt to the available space and animate changes in term size and position as votes arrive. The full term list and print report retain every approved term.
- Participation slides display the current room code, join link and QR code. Hosts can also show the instructions temporarily during a session with I.
- Self-paced surveys let participants move through the available slides on their own. The survey link and QR code work until the host closes the survey. Timed quiz competitions use host-paced sessions.
- In self-paced surveys, enable **Antwort erforderlich** under a question’s slide settings to require an answer before participants can continue. Optional questions can still be skipped. Use the participant view in the preview to rehearse the survey.
- For a shared tablet or computer, turn on **Mehrere Personen pro Gerät** in the self-paced survey’s **Live-Einstellungen**. After sending at least one answer and reaching the end, choose **Nächste Person starten** to begin at the first slide with a separate participant record. The previous replies remain in the results.
- Optional audience reactions work on every slide. Each participant can select or undo each enabled symbol once per slide. The host can review totals and export them as CSV.
- Video slides accept links from YouTube, Vimeo, Google Drive and Panopto Cloud. Start playback from the projector or load the player in the editor preview. The browser connects to the video provider when the player is loaded.
- Short forms with up to four text, email, date or choice fields. Hosts can review submissions and export them as CSV.
- Multiple-choice options can have their own images and descriptions. The images are available when voting and appear alongside the results.
- Interactive questions can also have one shared image next to or below the question. On narrow screens the image appears below the question.
- Multiple-choice results can use bars, columns, a pie, a ring or dots. Choose counts, percentages or both. For multi-select polls, pie and ring percentages use the number of votes, while the other charts use the number of respondents.
- Comparison slides show the results of two earlier questions side by side, including questions of different types.
- Mark one or more correct options on a poll to reveal its solution during a session. Showing the solution closes voting. Reopening voting hides the solution.
- Rating scales with custom endpoints, optional skipping and per-statement distributions. Ranking questions accept partial rankings and tally them by position.
- Point-allocation questions give each participant 100 points to distribute. Number guesses accept decimals and can be evaluated against a released solution with a tolerance.
- A 2×2 grid rates options on two independently configurable axes and shows their average coordinates and vote distributions.
- Picture slides and interactive image pins with an optional target area. Upload JPEG, PNG or WebP up to 8 MB and provide a short image description.
- Quiz lobby with nicknames and avatars. Hosts can reset an unsuitable name.
- Optional names for participants, with results per person and an Excel workbook across all sessions of a presentation
- Timed quizzes with multiple choice or typed answers, accepted variants, host grading, points by speed or a fixed score, and an animated leaderboard
- Optional music on the projector while a quiz question is open, with bundled [CC0 tracks](public/music/LICENSE.txt) or your own file
- Moderated Q&A with upvotes, a dedicated slide type, projector spotlight and a revocable guest-moderator link
- Email-verified host accounts with optional sign-in through Google and GitHub. Participants can join without registering.

The code is licensed under [AGPL-3.0](LICENSE).

## Try it locally

Install Docker with the Compose plugin, then run:

```sh
docker compose up --build -d
```

1. Open [the app](http://localhost:3000), select **Host-Bereich** and then **Konto erstellen**. Use a test address such as `host@example.test` and a password of at least ten characters.
2. Open the verification message in [Mailpit](http://localhost:8025) and follow its link. Mailpit captures the email locally. Sign in with the address and password you just used.
3. Open **Vorlagen** to use a workshop, quiz or retrospective as a starting point. In the editor, choose **Vorlagen** when adding a slide to insert an editable question with prepared options. **Neue Präsentation** also lets you begin with an empty slide. Select **Teilnahme testen** on any question slide to fill out the participant form and see the result of your test response. A short form shows the host's view of the submission. Test responses stay in the local preview. Use **Vorschau** to rehearse the whole presentation.
4. Select **Präsentieren** to open a room. Open **Beameransicht** in a second tab or use the room code under **Teilnehmen** in a private browser window to test an audience response.

For a host-paced question, choose **Antwortzeit beim Öffnen** to start a countdown the first time you show the slide. The timer continues when you visit another slide. Use **Countdown abbrechen** or press **0** while it is running to keep collecting answers without a time limit.

In the host controls, use **Antworten zurücksetzen** to start a fresh round for the current question or for every question slide. The room code and participant connections stay active. When the selected questions already have answers, OpenLivePoll saves the full results snapshot in **Sitzungsverlauf**. Audience questions and reactions stay in the active room. A configured question timer starts again for the new round. A quiz question that is on screen starts over right away.

When the host advances, participants who have started an answer to an open question have up to 45 seconds to send it or choose **Zur aktuellen Folie**. A running timer can shorten that window. Close voting before advancing to end it immediately. Competition quizzes advance with the host.

On a **Quiz** slide, enable **Mehrere Optionen als richtig markieren** when several individual answers are valid. Participants choose one option. The countdown starts as soon as the slide opens. A correct answer earns between 500 and 1,000 points, depending on the time left. Set **Punkte** to **Fest** to award 1,000 points for every correct answer. **Ergebnisse freigeben** shows the valid options, and each participant sees whether their own answer was right and how many points it earned. Insert a **Quiz-Rangliste** slide after a quiz block to show up to ten participants ranked by points from earlier quiz slides. A second leaderboard starts from the previous standings and animates the changes. Sessions recorded before speed scoring keep one point per correct answer. The preview can use example scores or answers you enter during rehearsal.

Add a **Quiz-Lobby** slide before the first quiz question to show the room code and everyone who has joined. Participants can choose a nickname, and each person gets an avatar. **Quiz starten** opens the first question. In the host view, open **Teilnehmende** to reset an unsuitable nickname. Nicknames must be unique within the room and pass the local word filter.

Under **Live-Einstellungen**, enable **Namen der Teilnehmenden abfragen** to require a name before the first answer. Participants see who can read their name and when it is deleted. After the session, **Ergebnisse pro Person** lists every answer by participant and offers an Excel file. **Sitzungsverlauf** also exports up to 50 recent sessions of the presentation in one workbook. Without this setting, both show guest numbers and leave out the content of short forms. Shared result links never contain names.

Under **Live-Einstellungen → Musik für Quizfragen**, choose a bundled track or upload an MP3, M4A, OGG or WAV file of up to 10 MB. The music plays in **Beameransicht** while a quiz question is open. Browsers block sound in a tab nobody has used yet, so select **Musik aktivieren** there once before you begin.

Use **Hinweis für Teilnehmende** below a poll, word cloud or other non-quiz question to add an example or instructions of up to 300 characters. Participants see the hint under the question. On the projector, open **Hinweis zur Frage** to show it. In the host view, **Frage korrigieren** adjusts the current question text and its hint for this session. Answers stay attached to the same question. The presentation editor controls the text for future sessions.

The local app, test email inbox and database bind to loopback. The Compose file keeps the database in a named volume. Use `docker compose down` to stop the stack.

The editor automatically saves presentations as you work, including incomplete drafts. Once the editor shows **Entwurf gespeichert**, you can close the tab and reopen it under **Meine Präsentationen**. If several items need attention when you select **Präsentieren**, **Präsentation vervollständigen** shows each affected slide or setting. Select an entry to jump to it. In the slide list, use the arrow keys to navigate, or Home and End to jump to the first or last slide. The **Folie hinzufügen** button inserts slides after the current one. Search slide types or templates by keyword. Press Enter to select a single match or move focus to the results. Choose **Eigene Folien** there to copy a selection from another presentation in its original order, including any associated images. Use **Duplizieren** to reuse a slide within a presentation and drag it in the slide list or use the arrow buttons to reorder it. Add private notes under **Moderationsnotizen**. The host can read the notes for the current slide and press N to jump to them while presenting.

Under **Meine Präsentationen**, choose **Neuer Ordner** to group presentations. Folders can contain subfolders. Use **Verschieben** in the three-dot menu of a presentation or folder to put it somewhere else. A presentation created inside a folder stays there. Deleting a folder keeps its contents and moves them one level up.

Use **Folien auswählen** to mark slides on desktop or touch devices. Ctrl or Cmd with a click toggles individual slides. Shift with a click or an arrow key selects a range. Drag a marked slide to move the selection together, or use the arrow buttons to move each selected group one position. You can duplicate, skip, restore or remove the selection in one step and undo the change in the editor.

Open **Folienübersicht** to browse the presentation as thumbnails. The previews show the slide titles and a short excerpt, such as the first poll options. Change the thumbnail size with the plus and minus buttons. Select a thumbnail to open its slide in the editor, or use **Folien auswählen** to arrange and edit several slides together.

Open the three-dot menu beside a slide with a tap, right-click or Shift+F10. The menu applies to the selected slides when opened on one of them. Use it to insert a slide after the current one, compare questions, or run the copy, reorder and reserve actions. With focus in the slide list, Ctrl or Cmd+D duplicates the selection and Delete removes it.

Use the copy and paste buttons to reuse the current slide or a selection in another presentation. The OpenLivePoll clipboard is available to the same account across tabs in the same browser. With focus in the slide list, Ctrl or Cmd+C copies the current selection. Ctrl or Cmd+V pastes after the current slide when focus is outside a text field. A new presentation can also start with the copied slides.

Choose **Vergleichsfolie** in the slide picker and select two earlier questions. You can also mark the two questions and choose **Vergleichen**. Private and reserve questions, forms and competition quizzes are excluded. The comparison appears immediately by default. Use **Ergebnisse auf dieser Folie** to require a manual release. Release a number guess or image-pin question on its source slide before showing it in the comparison. When copying a comparison to another presentation, include its two sources to keep their links.

Choose **Mehrfachauswahl** to start a poll that allows up to two answers per person. **Folientyp ändern** switches between **Abstimmung** and **Mehrfachauswahl** while keeping the question and its options. Both accept up to 30 options. Use **Liste bearbeiten** to edit or reorder the entire list, one option per line. Images, colors and correct-answer markers follow unchanged options. You can also paste several lines into an answer field or move one option with its drag handle or three-dot menu.

Open **Bild zur Frage** below an interactive question to upload an illustration and provide a short image description. The image appears in rehearsal, on the projector, on participant devices and alongside the selected slide in shared or printed results.

When a poll has two written answers, its example chart appears in the editor. Choose **Meiste Stimmen zuerst** to rank the displayed results by vote count. On the projector, options move to their new positions as the ranking changes, with instant updates when reduced motion is enabled. Select an answer label in the chart to jump to its editing field. Click the color swatch next to an answer to set its color across chart types. Use **Standardfarbe** in that option’s menu to restore its default. Use **Folienakzent** above the question to adjust the accent on one slide, including a word cloud.

Use the undo and redo buttons at the top of the editor to revisit recent changes, including changes saved automatically. Typing in one field is grouped as one edit until you leave the field. The history is available while the editor is open. When focus is outside a text field, Ctrl+Z or Cmd+Z undoes an edit and adding Shift redoes it.

## Run a session

Choose **PDF importieren** when adding a slide to reuse selected pages from a PDF of up to 60 MB. The editor renders the PDF in your browser and uploads the selected pages as image slides. Extracted text becomes the editable image description. Export a PowerPoint or Keynote presentation as PDF to import it through the same workflow.

Use **Design** in the editor to choose a palette, an accent color and a heading font for the presentation. Open **Folieneinstellungen → Layout** to align or resize a slide title or change how an image is displayed. An imported PDF page starts with **Nur Bild**, which fits the original page on the projector. Preview the design before presenting. Shared results keep the design and layouts used in their session.

1. Open **Live-Einstellungen** in the editor toolbar to set the participation pace, when questions are accepted, whether they require approval, and how the projector reveals results. Add a Q&A slide if you want to reserve time for questions.
2. Select **Vorschau** to rehearse with test answers. Incomplete slides show what to finish. Use the arrow keys to move between slides, or switch between projector and participant views on a phone. Choose **Präsentieren** once every slide is ready to open a real room. Share the code or link and open **Beameransicht** for the audience. The host can navigate with the arrow keys, pause polling and show results independently. Quiz questions start their countdown when you open the slide.
   Use **Startoptionen** beside **Präsentieren** to open a new room directly on the first or the current slide. The first-slide option skips reserve slides. An existing session opens at its current position.
   In **Beameransicht**, open **Steuerung** for slide navigation, result visibility and join instructions. The arrow keys, H for results and I for instructions also work with the controls folded away.
   The host and projector show how many people have answered the current question, including before results are released. A participant counts once per slide. For private results and short forms, the response count appears in the host view only.
   For a choice poll, use **Diagramm und Werte** in the host view to change the chart, labels or result order during the session. These changes apply to the session and its reports.
   Use **Überspringen** in the editor to keep a slide in reserve. Next and previous ignore reserve slides. To show one during a session, select it directly in the host's slide navigation.
   In **Live-Einstellungen**, enable **Freigegebene Ergebnisse nach eigener Antwort auf Teilnehmergeräten anzeigen** before starting the session to share released poll results with participants after they answer. This also works on self-paced slides with instant results. Press H in the host view to show or hide results. Private results and short forms stay with the host. Competition quizzes keep their separate solution and leaderboard.
   For a choice poll, word cloud or open question, use **Ergebnisse im Host-Bereich gruppieren** in the editor to select an earlier single-choice poll. The host sees the comparison open automatically when showing that slide or reviewing its results. **Antwortgruppen vergleichen** lets the host choose a different grouping during the session. Groups use approved text responses.
3. In **Moderation**, approve or reject incoming questions. The audience can upvote approved questions. Choose **Auf Beamer zeigen** to spotlight an open question, or use a Q&A slide to automatically surface the most upvoted open question. Select **Als beantwortet markieren** when done. A revocable moderation link lets another person help from their own browser.
   On a word cloud, choose **Begriffe pro Person** to set the limit. Enable **Begriffe einzeln senden** to let participants add terms one at a time until they reach it. Each person can submit a given term once. Use **Teilnahme testen** to try adding terms in the editor.

   On word clouds and open questions, use **Textbeiträge** in the editor to review submissions first or include them in the results immediately. **Ergebnisse auf dieser Folie** controls when the projector shows the results. In the host view, turn on **Begriffe ausblenden** and select a term in the word cloud to hide its matching entries. Use **Antworten moderieren** to review and restore submissions.
   Choose **Wortfilter einstellen** on a word cloud or open question to select languages for the presentation. Matches from the [local profanity dictionaries](https://github.com/2Toad/Profanity) stay hidden in public results and remain available to the host for review and CSV export. On a word cloud, each term is checked separately.
   On a free-text slide, **Beiträge pro Person** sets the limit from one to five. New free-text slides created in the editor allow three contributions by default. Each contribution can be moderated separately.
   Use **Darstellung der Antworten** to switch between a list, cards and cards that follow new approved responses on the projector. The host can change the layout for the current session. In the projector view, turn off **Neuen Beiträgen folgen** to read earlier responses without auto-scrolling. Shared results and print reports display all approved responses.

   Turn on **Über Beiträge abstimmen** to set the voting budget per participant and allow several votes for the same contribution. In a host-paced session, **Beitragsabstimmung starten** closes submissions and lets participants vote on other people's approved contributions. Once the host ends voting, the ranked results appear on the projector and the participant screens. Session history and CSV include the vote totals. The presentation preview uses example contributions to rehearse voting.
4. After the session, open **Sitzungsverlauf** to review previous answers and questions or download the CSV. In **Druckansicht**, select slides, then choose **Drucken / PDF speichern** to save a report through the browser. Choose **Ergebnisse teilen** to create a revocable link for selected slides. Recipients can browse and print the shared results without an account. Private slides, reserve slides and unapproved contributions are excluded from shared results. The CSV export includes counts by scale value, rank position, numeric guess and grid coordinate, plus point totals by option. A new session uses a fresh code and fresh responses.

## Develop

Use Node.js 24 and PostgreSQL 18. Docker Compose can supply PostgreSQL and SMTP while Node runs locally.

```sh
docker compose up -d postgres mailpit
cp .env.example .env
npm ci
```

In `.env`, set `APP_URL=http://127.0.0.1:5173`, uncomment `DATABASE_URL` and leave SMTP pointed at the local Mailpit listener on port 1025.

```sh
npm run db:migrate
npm run dev
```

Open [the Vite development server](http://127.0.0.1:5173). To exercise the built application against a dedicated test database, export its `DATABASE_URL` in your shell and run:

```sh
npm run typecheck
npm run db:migrate
npm run build
npx playwright install chromium
npm test
npm run test:restart
npm run test:load
```

To repeat only the account use cases, run `npm run test:accounts`. They cover sign-up, confirmation links, repeated sign-up, password reset, failed mail delivery, sign-in, Google and GitHub accounts and the email layout, with one test per use case in [`tests/accounts.spec.ts`](tests/accounts.spec.ts). Add a test there when you find another case. `npm test` and CI include them. A run can pause for up to a minute to stay within the app's limit for account emails.

The tests start their own app processes and SMTP fixtures. Playwright uses ports 11025 and 18025 for those fixtures. Override them with `TEST_SMTP_PORT` and `TEST_INBOX_PORT` if needed. The restart check uses a real PostgreSQL database and verifies concurrent submissions, reconnect state after a process restart, quiz deadlines and cascading deletion. The load check opens 300 HTTP event streams across three rooms and submits 300 answers. It reports p95 slide update latency and checks delivery of the final tally to all 100 participants in the room with results enabled on their devices.

## Architecture and self-hosting

React renders the host, projector and participant views. Express serves the built UI and JSON API from one origin. PostgreSQL stores accounts, decks and durable live state. Clients use Server-Sent Events to learn when to read the latest role-specific state. The first release is designed for **one app process per database** because event delivery is in memory. PostgreSQL remains the source of truth after a restart.

Uploads are resized, stripped of metadata and saved in PostgreSQL as WebP. Images can be fetched by their owner and by authorized viewers of the relevant slide. Each host has 64 MiB of image storage. Uploads reclaim space from files that have gone unreferenced for at least 24 hours. Images referenced by a current deck or saved session stay available.

See [deployment and recovery](deploy/README.md), [GitHub and hosting maintenance](deploy/MAINTENANCE.md), [contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md).
