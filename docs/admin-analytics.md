# Admin question analytics

Open `/admin/analytics` from the admin dashboard. The server permits only `admin`, `member`, and `grader` roles. Raw analytics records have no client read or write grants.

Filters appear in sequence: subject, then content type, then set or article, then attempt/date/version options. Questions and previous/next navigation follow numerical order. Compact result rows use gray for unanswered submitted responses, red for incorrect choices, and green for correct responses, in that order. No class roster or not-submitted count is inferred. Question details show aggregate option/score counts, answer checks, topics, and source metadata; student names and usernames are not returned or displayed.

## Metrics and storage

- `analyticsSources/{sourceHash}/attempts/{attemptHash}` keeps submissions independently of the existing latest-attempt and XP records. Submission IDs deduplicate network retries. FRQs use their existing submission ID.
- `versions`, `manifests`, and `templates` under each source preserve trusted published question and rubric snapshots. Version registration happens when a signed-in learner opens the source and does not count as a submission. Meaningful prompt, choice, answer-key, stimulus, or rubric changes create separate versions.
- New MCQs receive stable `analyticsId` values in the editor. Older questions get deterministic identities before editing. Reordering preserves those identities.
- First attempts are determined per student, source, question, and version before submission-date filtering. FRQ grade eligibility is applied afterward; a later graded retry does not replace an ungraded first attempt.
- MCQ set accuracy is total correct divided by total gradable responses. Unanswered gradable questions count as incorrect and have their own distribution bar. Multi-answer selection rates can total more than 100%.
- FRQs show only valid graded question responses, with official and self grades kept separate. Scores use the submitted rubric snapshot. Grade changes and deletions are read again on refresh.
- Median active time excludes missing timing and reports sample size. It pauses on hidden tabs, explicit pauses, review, and feedback screens. Article blocks must also be in view. Saved test and FRQ draft timing can resume with the draft.
- Local calendar date filters use the admin's named timezone, including daylight saving changes. The selected end date is inclusive.

The `analyticsConfig/collection` document records the start of complete collection, initialized when a signed-in learner first prepares a source. Existing historical records are not backfilled or blended into the new metrics. FRQ retries after that boundary remain eligible beyond one hour, using the original server submission date; pre-boundary and future submissions are rejected. Before configuration exists, only recent submissions can bootstrap collection. Student submission, feedback, XP, and grading remain separate from analytics delivery. Failed deliveries are retained per account in a browser outbox and retried while an instrumented question view is open. Concurrent flushes share their delivery promise, include newly queued items, and continue past individual failures. Temporary authorization failures remain queued.

FRQ grading and feedback share a submitted-template loader. The latest local submission's rubric is cached per account for immediate self-grading without waiting for analytics delivery. Other lookups prefer the server snapshot, with a three-second timeout, then fall back to the current Firestore template if analytics is unavailable. This preserves access during outages, but a different browser may use an edited current rubric while the historical service is unavailable; guaranteeing historical grading across such outages requires storing trusted snapshots with the core submission independently of analytics.

Queries paginate complete source history, with an explicit 50,000-record safety limit rather than silently truncating statistics. Beyond that limit, add server summaries while preserving exact first-attempt and median semantics. The content selector uses subject curriculum metadata rather than fetching every question document. No new composite indexes are required by these queries.

The Firestore rules change permits optional active-time maps in existing drafts. **Deploy and verify `firestore.rules` before releasing the new application**, since old rules reject drafts containing `activeMs`. The rules remain compatible with the existing app, so rules can safely ship first. Rules tests cover MCQ/FRQ drafts with timing, legacy drafts without timing, malformed timing and maps exceeding 500 entries. This change does not grant client access to analytics collections.
