import type { Catalogue } from "../index.js";

/**
 * The workshop, in English: the library of things to guess, the playlists that
 * arrange them, the launch screen, and the history every finished evening leaves
 * behind.
 *
 * Nothing an author *wrote* is in here — a media's title, a playlist's name, a
 * category — because those are their words. What is here is the furniture around
 * them.
 */
export const atelierEn = {
  /* -------------------------------- the library ----------------------------- */
  "lib.title": "Library",
  "lib.loading": "Loading…",
  "lib.count": "{count} media",
  "lib.countUnfinished": "{count} media · {unfinished} to finish",
  "lib.importYoutube": "Import a YouTube playlist",
  "lib.newMedia": "New media",
  "lib.search": "Search for a title…",
  "lib.searchLabel": "Search",
  "lib.all": "All",
  "lib.noResults": "No results",
  "lib.empty": "The library is empty",
  "lib.clearFilters": "Clear the filters",
  "lib.addFirst": "Add a first media",
  "lib.noMatch": "No media matches that search.",
  "lib.whatIsMedia":
    "A media is a thing to be guessed: a clip, a question, a picture. Playlists then put them together.",
  "lib.unfinished": "to finish",
  "lib.duplicate": "Duplicate {title}",
  "lib.delete": "Delete {title}",
  "lib.deleteTitle": "Delete this media?",
  "lib.cancel": "Cancel",
  "lib.confirmDelete": "Delete",
  "lib.checkingUsage": "Checking which playlists use it…",
  "lib.usedNowhere": "This media is in no playlist.",
  "lib.willBeRemoved": "It will be removed from {count} playlist(s).",

  /* Choosing several rows at once. The bar only exists while something is
     chosen, so its labels never have to describe an empty selection. */
  "lib.select": "Select {title}",
  "lib.selected": "{count} selected",
  "lib.selectAll": "Select this page",
  "lib.clearSelection": "Clear",
  "lib.deleteSelected": "Delete the selection",
  "lib.deleteManyTitle": "Delete {count} media?",
  "lib.deleteManyDesc": "This cannot be undone.",
  "lib.usedNowhereMany": "None of them is in a playlist.",
  "lib.willBeRemovedMany":
    "They will be removed from {count} playlist(s) between them.",
  "lib.import.title": "Import a YouTube playlist",
  "lib.import.desc":
    "Every video becomes a blind test. The title and the artist are guessed from the video title, so read them over afterwards.",
  "lib.import.close": "Close",
  "lib.import.run": "Import",
  "lib.import.reference": "Playlist link or id",
  "lib.import.playlistLabel": "YouTube playlist",
  "lib.import.category": "Category to apply (optional)",
  "lib.import.categoryLabel": "Category",
  "lib.import.done": "{count} media imported.",
  "lib.import.doneUnfinished":
    "{count} media imported, {unfinished} of them to finish.",
  "lib.import.failed": "The import failed.",

  "lib.generated.label": "Generated catalogue",
  "lib.generated.include": "Included",
  "lib.generated.exclude": "Left out",
  "lib.generated.only": "Only",
  "lib.generatedMeta": " · generated",

  "pager.label": "Pages",
  "pager.range": "{from}–{to} of {total}",
  "pager.prev": "Previous",
  "pager.next": "Next",
  "pager.page": "Page {page}",

  /* ------------------------------- the playlists ---------------------------- */
  "pl.title": "Playlists",
  "pl.lede": "A playlist becomes a game. Players join with a code.",
  "pl.new": "New playlist",
  "pl.defaultName": "New playlist",
  "ple.readOnly": "Someone else’s quiz",
  "ple.readOnlyHint":
    "Shared publicly by {owner}. Duplicate it to make it yours and edit freely.",
  "ple.duplicateToEdit": "Duplicate to edit",
  /* ------------- the media editor: one line per authoring field ---------- */
  "field.youtube": "YouTube video",
  "field.youtubeHint": "YouTube link or id",
  "field.youtubeHelp":
    "Paste a link and the title and artist are filled in for you.",
  "field.guessClip": "Clip to guess",
  "field.revealClip": "Reveal clip",
  "field.start": "Start",
  "field.end": "End",
  "field.question": "Question",
  "field.questionEg": "What is the capital of Mongolia?",
  "field.estimateEg": "How many kilometres from the Earth to the Moon?",
  "field.explanation": "Explanation (optional)",
  "field.explanationHint": "Shown after the reveal",
  "field.image": "Image",
  "field.imageOptional": "Image (optional)",
  "field.imageHint": "https://… or /guess_img/…",
  "field.urlHint": "https://…",
  "field.besideQuestion": "Shown next to the question.",
  "field.unit": "Unit (optional)",
  "field.unitEg": "km",
  "field.besideInput": "Shown next to the players’ input box.",
  "field.effect": "Effect",
  "field.blur": "Blur",
  "field.pixelate": "Pixelate",
  "field.startZoom": "Starting zoom",
  "field.startStrength": "Starting strength",
  "field.strengthHelp": "The higher it is, the less readable the image starts.",
  "field.grid": "Grid",
  "field.gridHelp":
    "Build a grid by theme, or leave it empty and give one image below.",
  "field.singlePanel": "Or a single panel image",
  "field.singlePanelHelp": "Used only when the grid is empty.",
  "field.studyTime": "Memorising time",
  "field.keepVisible": "Keep the image up while people answer",
  "field.keepVisibleHelp": "Turned off, the game is much harder.",
  "field.oneToDisable": "1 to turn it off.",
  "field.whoWhat": "Who / what?",
  "field.answer": "Answer",
  "field.title": "Title",
  "field.year": "Year",
  "field.artist": "Artist",
  /*
   * The prompt for a round whose answer is what the music comes FROM, not what
   * the music is: an anime opening is answered with the anime, a theme with the
   * series, a level track with the game. One label over five genres, so it has
   * to be the word that covers all of them rather than any one of their names.
   */
  "field.work": "Film, series or game",
  /*
   * And the five genres that know better. The catch-all above is what a round
   * falls back to; a generated round says which of them it is.
   */
  "field.work.animeOpening": "Anime (opening)",
  "field.work.animeEnding": "Anime (ending)",
  "field.work.film": "Movie",
  "field.work.series": "TV series",
  "field.work.game": "Video game",
  "field.composer": "Composer",
  "field.piece": "Piece",
  /*
   * The number the endless mode draws against, and the one the reveal prints
   * small. Left empty it means nobody has judged this clip, which is not the
   * same as judging it average.
   */
  "field.difficulty": "Difficulty",
  "field.difficultyHelp":
    "0 if everyone at a party would name it, 100 if only an enthusiast would. Filled in by the draw on a generated round, and correctable afterwards - including mid-game, from the host screen. Empty means nobody has said.",
  "field.volume": "Volume",
  "field.volumeHelp":
    "Levels this clip against the rest of the playlist. 100 is full: turn it down only for a clip mastered louder than everything around it.",

  /* ----------- what an item is still missing before it can be played -------- */
  "miss.youtube": "the YouTube video",
  "miss.videoDoubt": "a correct video (this one is a cover or not from the work: replace it)",
  "miss.question": "the question",
  "miss.image": "the image",
  "miss.panel": "the grid, or a single panel image",
  "miss.answer": "at least one answer",
  "miss.choiceMissing": "a right answer that appears among its own choices",
  "miss.unknownKind": "a media type this version understands",
  "me.back": "← Library",
  "me.new": "New media",
  "me.whatKind": "What sort of thing is there to guess?",
  "me.untitled": "Untitled",
  "me.content": "Content",
  "me.answers": "Answers and points",
  "me.answersHint":
    "One answer per thing to find. The player names whatever they like and the server works out which one they meant.",
  "me.filing": "Filing",
  "me.internalTitle": "Internal title",
  "me.internalTitleHint": "For finding this again. Never shown to players.",
  "me.category": "Category",
  "me.categoryHint": "Free text: “the eighties”, “cinema”…",
  "me.date": "Date",
  "me.dateHint": "Used by the chronological mode.",
  "me.timing": "Timing",
  "me.defaults": "By default: {answer} s to answer, {reveal} s of reveal.",
  "me.customise": "Customise for this media",
  "me.backToDefault": "Back to the default",
  "me.seconds": "seconds",
  "me.ready": "ready",
  "me.playable": "Playable in a game.",
  "me.draft": "draft",
  "me.missing": "Missing {fields}.",
  "me.cancel": "Back",
  "me.save": "Save",
  "me.saveFailed": "Could not save.",
  "me.test": "Test",
  "me.testHint": "Saves, then plays this media on its own, as in a game.",
  "me.testFailed": "Could not start the test.",
  "me.answerTime": "Answering time",
  "me.revealTime": "Reveal length",
  "ans.label": "Prompt",
  "ans.labelHint":
    "Optional. Left empty, the player is asked nothing: they name what they see.",
  "ans.labelEg": "Title, Artist, Year…",
  "ans.points": "Points",
  "ans.strictness": "Strictness",
  "ans.none":
    "No answers: this media cannot be played until it has at least one.",
  "ans.add": "Add an answer",
  "ans.total": "Round total: {points} points",
  "ans.aliasesEg": "Die Aerzte, Aerzte",
  "ans.choiceN": "Choice {n}",
  "ans.removeChoice": "Remove choice {n}",
  "ans.addChoice": "Add a choice",
  "ans.tolerance.exact": "Exact",
  "ans.tolerance.normal": "Normal",
  "ans.tolerance.loose": "Loose",
  "ans.remove": "Remove {what}",
  "ans.thisAnswer": "this answer",
  "ans.exact":
    "Must be written exactly: case, accents and punctuation included.",
  "ans.numbersExact": "Numbers stay exact. Everything else is very forgiving.",
  "ans.veryLoose":
    "Very forgiving: several mistakes, phonetic spelling, swapped letters.",
  "ans.numbersStrict":
    "Numbers must be exact. The rest tolerates case, accents and one mistake.",
  "ans.normal":
    "Case, accents and punctuation ignored. One mistake per longish word, swapped letters and phonetic spelling are all tolerated.",
  "ans.correct": "Correct answer",
  "ans.aliases": "Other accepted wordings",
  "ans.aliasesHint":
    "Comma separated. For genuinely different names, not for typos.",
  "ans.offerChoices": "Offer choices",
  "ans.offerChoicesHint":
    "A player can answer blind for more points, or reveal the choices for fewer.",
  "ans.choices": "The choices offered",
  "ans.choicesHint":
    "The correct answer must appear in the list, spelled identically.",
  "ans.directBonus": "Blind-answer bonus",
  "ans.directBonusHint":
    "Extra points when the player does not reveal the choices.",
  "pl.live": "Game in progress:",
  "pl.liveWaiting": " (waiting for players)",
  "pl.liveOver": " (finished)",
  "pl.liveEmpty": " (nobody left in it)",
  "pl.livePlayers": " ({connected}/{players} connected)",
  "pl.resume": "Resume",
  "pl.reopen": "Reopen",
  "pl.end": "End",
  "pl.endSure": "End it?",
  "pl.ended": "Game {code} ended.",
  "pl.endFailed": "Could not end that game.",
  "pl.none": "No playlist",
  "pl.createFirst": "Create the first one",
  "pl.whatIsPlaylist":
    "A playlist gathers media in the order they will be played.",
  "pl.publicOnes": "Public playlists",
  "pl.newDialog": "New playlist",
  "pl.cancel": "Cancel",
  "pl.create": "Create",
  "pl.name": "Name",
  "pl.namePlaceholder": "Saturday night",
  "pl.deleteTitle": "Delete this playlist?",
  "pl.deleteDesc": "{name}: the media it holds are not deleted.",
  "pl.delete": "Delete",
  "pl.untitled": "Untitled",
  "pl.duplicate": "Duplicate {name}",
  "pl.deleteOne": "Delete {name}",
  "pl.emptyMeta": "Empty",
  "pl.mediaCount": "{count} media",
  "pl.publicMeta": " · public",
  "pl.toFinish": "{count} to finish",
  "pl.ready": "ready",
  "pl.launch": "Launch",
  "pl.copiedPartly":
    "“{name}” was copied, but {count} media belong to their author and could not be taken along.",

  /* -------------------------------- the history ----------------------------- */
  "hist.title": "History",
  "hist.lede": "The games played, and what everybody took from them.",
  "hist.none": "No game on record",
  "hist.noneNote":
    "Finished games will appear here, with their podium and their honours.",
  "hist.honours": "Honours",
  "hist.player": "Player",
  "hist.games": "Games",
  "hist.wins": "Wins",
  "hist.totalPoints": "Points scored",
  "hist.bestScore": "Best score",
  "hist.awards": "Distinctions",
  "hist.badges": "Achievements",
  "hist.cz": "CoronaZ · honours and records",
  "hist.survivor": "Survivor",
  "hist.raids": "Raids",
  "hist.kills": "Kills",
  "hist.bosses": "Bosses",
  "hist.trophies": "Trophies",
  "hist.kuneAccount": "Kune account",
  "hist.gamesSection": "Games",
  "hist.rounds": "{count} rounds · code {code}",
  "hist.fastestWin": "Fastest winning raid · {scenario}",
  "hist.turns": "{count} turns",
  "hist.pts": "{points} pts",

  /* ------------------------------ the launch screen ------------------------- */
  "launch.notFound": "Playlist not found.",
  "launch.title": "Open a room",
  "launch.thisGame": "this game",

  /* --------------------------- arranging one playlist ----------------------- */
  "ple.back": "← Playlists",
  "ple.name": "Playlist name",
  "ple.launch": "Launch",
  "ple.save": "Save",
  "ple.saved": "Saved",
  "ple.public": "Public playlist",
  "ple.publicHint": "Visible to other accounts, editable only by you.",
  "ple.inPlaylist": "In the playlist",
  "ple.allReady": "all ready",
  "ple.addFromLibrary": "Add media from the library on the right.",
  /* One press for everything the search and the chips are showing. */
  "ple.addAll": "Add all {count}",
  "ple.library": "Library",
  "ple.available": "{count} available",
  "ple.search": "Search…",
  "ple.searchLabel": "Search the library",
  "ple.libraryEmpty": "The library is empty.",
  "ple.addMedia": "Add a media",
  "ple.nothingLeft":
    "Everything is already in the playlist, or nothing matched.",
  "ple.unfinishedMeta": " · to finish",
  "ple.searchPlaylist": "Search the playlist…",
  "ple.searchPlaylistLabel": "Search the playlist",
  "ple.problem.label": "Show",
  "ple.problem.any": "Every problem",
  "ple.problem.duplicate": "Duplicates",
  "ple.problem.video": "Wrong video",
  "ple.problem.genre": "Genre",
  "ple.problem.legacy": "Old label",
  "ple.problem.extreme": "Doubtful difficulty",
  "ple.problem.unfinished": "To finish",
  "ple.videoProposal.label": "Proposed video",
  "ple.videoProposal.open": "Open {title} on YouTube",
  "ple.videoProposal.accept": "Accept",
  "ple.videoProposal.reject": "Refuse",
  "ple.videoProposal.acceptLabel":
    "Replace the video of {title} with the proposed one",
  "ple.videoProposal.rejectLabel": "Refuse the video proposed for {title}",
  "ple.filter.genre": "Genre",
  "ple.noMatchInPlaylist": "Nothing in the playlist matches.",
  "ple.add": "Add {title}",
  "ple.move": "Move {title}, position {position}",
  "ple.remove": "Remove {title}",
  "ple.editMedia": "Edit {title} (opens in a new tab)",
  /* ------- possible duplicates in the generated-rounds catalogue (admin) ---- */
  "ple.duplicate.flag": "Possible duplicate: {title}",
  "ple.duplicate.count": "{count} possible duplicate(s)",
  "ple.duplicate.title": "Possible duplicate",
  "ple.duplicate.explains":
    "This entry looks like other entries in the catalogue. Keep one of them, or mark them as different.",
  "ple.duplicate.sameVideo": "Same YouTube video",
  "ple.duplicate.sameTrack": "Same recording",
  "ple.duplicate.similar": "Very similar",
  "ple.duplicate.clear": "Not duplicates",
  "ple.duplicate.delete": "Delete this media",
  "ple.duplicate.cancel": "Cancel",
  "ple.duplicate.deleteRedundant": "Delete {count} exact duplicate(s)",
  "ple.duplicate.deleteRedundantTitle": "Delete exact duplicates",
  "ple.duplicate.deleteRedundantExplains":
    "{count} copies of the same video or the same song will be deleted. The most viewed copy of each is kept; entries that are only “very similar” are left alone.",
  "ple.duplicate.deleteRedundantConfirm": "Delete ({count})",
  "ple.duplicate.keeps": "keeps: {title} · {genre} ({reason})",
  "ple.duplicate.keepsUnknown": "keeps the other copy",
  "ple.duplicate.hiddenMeta": " · left out of games",
  "ple.duplicate.hidden":
    "This entry sits out of every game until the flag is settled: the most viewed entry plays instead.",
  /* ------- rounds rated easy that no room ever finds (admin) ------- */
  "ple.extreme.count": "{count} doubtful difficulty rating(s)",
  "ple.extreme.badge": "{difficulty}?",
  "ple.extreme.easyUnconfirmed":
    "Rated {difficulty}: only the artist is famous, the song itself is not a hit in its genre. Set the difficulty by hand if it really is a classic.",
  "ple.extreme.hardContradicted":
    "Rated {difficulty}, yet widely watched or well ranked on Deezer: the artist was probably not found under this name.",
  "ple.extreme.unscored":
    "Rated {difficulty} the old way, with no figure to back it.",
  "ple.extreme.deepCut":
    "Rated {difficulty}: almost nobody knows this one. Delete it, or set its difficulty by hand to keep it.",
  "ple.extreme.notFound":
    "Found nowhere on Deezer, Wikipedia or AniList: the answer may be wrong (the singer or the song instead of the anime) or misspelt. Difficulty {difficulty} kept as it was.",
  /* ---------- genres in question in the generated-rounds catalogue (admin) ---------- */
  "ple.genre.flag": "Genre to check: {title}",
  "ple.genre.count": "{count} genre(s) to check",
  "ple.genre.title": "Genre to check",
  "ple.genre.unknownGenre":
    "This genre no longer exists: no game can deal this entry.",
  "ple.genre.wrongShape":
    "This genre does not expect this kind of answer: a work where the entry has an artist and a title, or the other way round.",
  "ple.genre.labelDisagrees":
    "The question names another genre, such as “Movie” on an anime opening.",
  "ple.genre.seedElsewhere":
    "The reference catalogues (Deezer, AniList, Wikidata) file this artist or work under another genre, never this one.",
  "ple.genre.artistElsewhere":
    "Every other entry by this artist is in another genre.",
  "ple.genre.legacyFlag": "Old label: {title}",
  "ple.genre.legacyBadge": "Old label",
  "ple.genre.legacyCount": "{count} old label(s)",
  "ple.genre.legacy":
    "Old entry: the question still asks for “a film, series or game”. Confirm or change its genre to fix it.",
  "ple.genre.fixAll": "Fix the old labels",
  "ple.request.title": "Ask for more songs",
  "ple.request.pending": "{count} waiting",
  "ple.request.explain":
    "An artist's best-known songs on Deezer, or a film, series, game or anime by its name. The next fill, a room's or the night's, searches them before anything else in their genre.",
  "ple.request.genre": "Genre",
  "ple.request.genrePlaceholder": "Choose a genre",
  "ple.request.artist": "Artist",
  "ple.request.work": "Title",
  "ple.request.count": "Songs",
  "ple.request.submit": "Ask",
  "ple.request.failed": "The request could not be made",
  "ple.request.status":
    "{filed}/{seeds} added · {waiting} waiting · {missed} not found",
  "ple.request.cancel": "Cancel",
  "ple.listen.open": "Listen to the clip of {title}",
  "ple.listen.guess": "Clip ({from}–{to} s)",
  "ple.listen.reveal": "Reveal",
  "ple.listen.difficulty": "difficulty {difficulty}",
  "ple.gaps.title": "What the catalogue is missing",
  "ple.gaps.explain":
    "Well-known artists the catalogue has few songs of, across all genres, and well-known works it does not have yet. What is already asked for is left out.",
  "ple.gaps.loading": "Reading the catalogue…",
  "ple.gaps.artists": "Artists",
  "ple.gaps.works": "Films, series, games and anime",
  "ple.gaps.artistDetail":
    "{rounds} song(s) in the catalogue · {charts} in the charts",
  "ple.gaps.workSearched": "searched already, nothing kept",
  "ple.gaps.workWaiting": "not searched yet",
  "ple.gaps.asked": "Asked",
  "ple.request.needSearch": "{count} need a YouTube search",
  "ple.request.runNow": "Search now ({count} searches)",
  "ple.request.runStarted": "Fill started",
  "ple.request.pick": "Which one?",
  "ple.request.fans": "{count} fans",
  "ple.request.back": "Back",
  "ple.request.noArtist": "Deezer knows nobody by that name",
  "ple.request.noArtistSongs": "Deezer knows nobody by that name: ask for their songs by title below",
  "ple.songs.title": "Ask for songs by title",
  "ple.songs.explain":
    "One song a line, as “Artist - Title”: for an artist Deezer does not know, or a song that is not among their best known. Each goes to its artist's genre, or to the genre chosen above; the next fill finds its video on YouTube.",
  "ple.songs.label": "Songs",
  "ple.songs.submit": "Ask for these songs",
  "ple.songs.asked": "{count} song(s) asked for",
  "ple.songs.unreadable": "{count} line(s) without “Artist - Title”",
  "ple.songs.reason.invalid": "{count} not a name",
  "ple.songs.reason.duplicate": "{count} named twice",
  "ple.songs.reason.in-catalogue": "{count} already in the catalogue",
  "ple.songs.reason.already-asked": "{count} already asked for",
  "ple.songs.reason.no-genre": "{count} with no genre to go to",
  "ple.fill.loading": "Fill running: loading the lists…",
  "ple.fill.running": "Fill running · {genre} · {saved} added",
  "ple.fill.left": "{videos} known song(s) and {searches} search(es) left",
  "ple.fill.leftFree": "{videos} known song(s) left",
  "ple.fill.end": "expected to end around {time}",
  "ple.fill.last": "Last fill: {saved} added, ended at {time}",
  "ple.genre.current": "Current genre: {genre}",
  "ple.genre.suggested": "Suggested: {genres}",
  "ple.genre.none": "none",
  "ple.genre.choose": "Genre",
  "ple.genre.alsoIn": "Also plays in",
  "ple.genre.edit": "Genres of {title}",
  "ple.genre.editTitle": "Genres",
  "ple.angle.intro": "intro",
  "ple.angle.verse": "verse",
  "ple.angle.chorus": "chorus",
  "ple.genre.apply": "Apply",
  "ple.genre.applyAll": "All {count} songs by {artist}",
  "ple.genre.applyAllHint":
    "“All songs” moves {artist}’s other songs too, and their next songs will go straight to this genre.",
  "ple.genre.dismiss": "The genre is right",
  "ple.genre.cancel": "Cancel",
  "ple.view.label": "View",
  "ple.view.list": "List",
  "ple.view.table": "Table",
  "ple.table.rank": "#",
  "ple.table.rankHint": "Rank in the table as sorted",
  "ple.table.difficulty": "Difficulty",
  "ple.table.title": "Song",
  "ple.table.genre": "Genre",
  "ple.table.year": "Year",
  "ple.table.actions": "Actions",
  "ple.table.range": "Difficulty",
  "ple.table.rangeFrom": "Lowest difficulty",
  "ple.table.rangeTo": "Highest difficulty",
  "ple.table.count": "{count} rows",
  "ple.table.hint":
    "Type a difficulty from 0 to 100, then Enter for the next row. Each difficulty or genre is saved at once.",
  "ple.table.difficultyOf": "Difficulty of {title}",
  "ple.table.genreOf": "Genre of {title}",
  "ple.table.byHand": "by hand",
  "ple.table.byHandHint": "Set by hand: no rescoring changes it.",
  "ple.table.failed": "Not saved. Try again.",
  "ple.table.stale":
    "No longer matches the filters: it leaves the table when they change.",
  "ple.catalogueName":
    "The shared catalogue keeps its name: the endless blind test finds it by it.",
  /* ------------------------- opening a room from a playlist ----------------- */
  "launch.failed": "The launch failed.",
  "launch.backPlaylist": "Playlist",
  "launch.of": "Launch “{name}”",
  "launch.playable": "{count} playable media",
  "launch.skippedMeta": " · {count} left out",
  "launch.ready": "Ready to play",
  "launch.readyOral":
    "Open the game screen on the TV and start the first round.",
  "launch.readyPhones": "The players scan, then you start the first round.",
  "launch.skipped": "Media left out",
  "launch.missing": "(missing {fields})",
  "launch.openScreen": "Open the game screen",
  "launch.solo": "Play solo on this device",
  "launch.options": "Game options",
  "launch.blindtest": "Endless blind test",
  "launch.blindtest.lede":
    "The rounds are found as the evening runs. The room itself is a room like any other.",
  "launch.blindtest.source": "What will be played",
  "launch.shuffle": "Random order",
  "launch.freshFirst": "Unplayed first",
  "launch.freshFirst.hint":
    "Still random, but what has never been played usually comes first, and what has been played comes later.",
  "launch.chronological": "Chronological order",
  "launch.chronological.hint": "By each media’s date.",
  "launch.autoAdvance": "Advance automatically",
  "launch.autoAdvance.hint":
    "Otherwise you move on by hand after every reveal.",
  "launch.stage": "Where the media plays",
  "launch.stage.everyone": "On everybody’s device",
  "launch.stage.tv": "On the television only: video and images",
  "launch.stage.everyone.hint":
    "Every phone gets the clip, the picture and the sound, and so does this screen. Nothing to plug in.",
  "launch.stage.tv.hint":
    "One screen plays the media; the phones get the prompts and the answer boxes. You choose which screen in the lobby.",
  "launch.oral": "No phones, out loud",
  "launch.oral.hint":
    "Only the TV shows anything, answers are said out loud and nothing is scored. It is also the mode for trying a playlist out alone.",
  "launch.combo": "Combo points",
  "launch.combo.hint":
    "Winning several rounds in a row multiplies the points: ×1.1, ×1.2… up to ×2.",
  "launch.comeback": "Catch-up points",
  "launch.comeback.hint":
    "The bottom third, if it is genuinely adrift, scores up to ×1.5 on what it finds.",
  "launch.attempts": "Tries per answer",
  "launch.buzzer": "Buzzer race",
  "launch.buzzer.hint":
    "One buzzer: whoever takes it is the only one who may answer. Get it wrong and the round is over for you. Replaces the bonus for answering first.",
  "launch.buzzerWindow": "Seconds to answer",
  "launch.buzzerWindow.hint":
    "How long the buzzer is held. Short keeps pressing early a gamble.",
  "launch.answerLimit": "Time to guess",
  "launch.answerLimit.hint":
    "At most, per round. Shorter rounds keep their own time; a blind test round normally lasts as long as its clip.",
  "launch.revealLimit": "Time on the answer",
  "launch.revealLimit.hint":
    "How long the answer stays up before the next round, at most. Only when the game advances by itself.",
  "launch.limit.none": "Each round’s own",
  "launch.limit.seconds": "{count} s at most",
  "launch.year": "Year of the song",
  "launch.year.hint":
    "Taken from each song's release date. To guess, it is a bonus point; as a clue, it shows on the screens while people guess the rest.",
  "launch.year.off": "Not used",
  "launch.year.guess": "To guess (bonus point)",
  "launch.year.clue": "Shown as a clue",
  "launch.attempts.hint": "How many wrong answers before a field locks.",
  "launch.filter.title": "What will be played",
  "launch.filter.kept": "media kept out of {total}",
  "launch.filter.genres": "Genres",
  "launch.filter.selectAll": "Select all",
  "launch.filter.selectNone": "Clear all",
  "launch.filter.categories": "Categories",
  "launch.filter.noGenre": "No genre",
  "launch.filter.difficulty": "Difficulty",
  "launch.filter.difficultyMin": "Lowest difficulty",
  "launch.filter.difficultyMax": "Highest difficulty",
  "launch.filter.difficultyMinOf": "Lowest difficulty, {genre}",
  "launch.filter.difficultyMaxOf": "Highest difficulty, {genre}",
  "launch.filter.difficulty.hint":
    "Only blind tests carry a difficulty, from 0 for the best known to 100. Media without one stay in the game whatever the setting.",
  "launch.filter.perGenre": "Set the difficulty genre by genre",
  "launch.filter.perGenre.hint": "Every genre kept then gets its own range.",
  "launch.filter.empty":
    "No media matches these settings. Keep more genres or widen the difficulty.",
  "launch.length": "Length",
  "launch.length.all": "The whole selection ({count})",
  "launch.length.rounds": "{count} rounds",
  "launch.length.hint":
    "With random order the rounds are drawn from the media kept; otherwise they are the first ones in the playlist.",
  "launch.create": "Create the game",
  "launch.howOral": "How it is played",
  "launch.howOral.1":
    "The TV shows the media, the room answers out loud, and you show the answer once everybody has had their say. Nothing is timed and nothing is scored.",
  "launch.howOral.2":
    "The game starts even with nobody in it, which makes it the quickest way to listen to a playlist end to end and check that it holds up.",
  "launch.howOral.3":
    "A phone can still join with the code if you want to test the player screen.",
  "launch.howScore": "How the score works",
  "launch.howScore.1":
    "Every answer is its own race: the first to find the title takes the maximum on that field, even if somebody else found the artist before them.",
  "launch.howScore.2":
    "Three things go into the total: the place taken on the answer, which counts for most; the time left on the clock; and the time against the other players who found it, which rewards whoever knew when the question was hard for everyone.",
  "launch.howScore.3":
    "Network lag is compensated: what counts is the moment the player pressed, not when their message arrived. Points have decimals, and that is normal.",
} satisfies Catalogue;

export default atelierEn;
