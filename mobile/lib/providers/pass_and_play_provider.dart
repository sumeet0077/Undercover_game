import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants.dart';
import '../data/word_packs.dart';
import '../models/player.dart';
import '../models/room_config.dart';
import '../services/audio_service.dart';
import '../services/tts_service.dart';

enum PassAndPlayPhase {
  setup,
  cardHandoff,
  cardReveal,
  clueRound,
  discussion,
  voteHandoff,
  voteSelect,
  voteResult,
  glitchGuess,
  gameOver,
}

class PassAndPlayPlayer {
  final String id;
  final String name;
  final String avatar;
  final String role; // PACK | SIGMA | GLITCH
  final String word;
  final bool isAlive;
  final bool isEliminated;

  const PassAndPlayPlayer({
    required this.id,
    required this.name,
    required this.avatar,
    this.role = 'PACK',
    this.word = '',
    this.isAlive = true,
    this.isEliminated = false,
  });

  PassAndPlayPlayer copyWith({
    String? id,
    String? name,
    String? avatar,
    String? role,
    String? word,
    bool? isAlive,
    bool? isEliminated,
  }) {
    return PassAndPlayPlayer(
      id: id ?? this.id,
      name: name ?? this.name,
      avatar: avatar ?? this.avatar,
      role: role ?? this.role,
      word: word ?? this.word,
      isAlive: isAlive ?? this.isAlive,
      isEliminated: isEliminated ?? this.isEliminated,
    );
  }
}

class PassAndPlayProvider extends ChangeNotifier {
  final Random _random = Random();

  PassAndPlayPhase _phase = PassAndPlayPhase.setup;
  RoomConfig _config = const RoomConfig();
  List<PassAndPlayPlayer> _players = [
    PassAndPlayPlayer(id: 'local_1', name: 'Player 1', avatar: AppConstants.canonicalAvatars[0]),
    PassAndPlayPlayer(id: 'local_2', name: 'Player 2', avatar: AppConstants.canonicalAvatars[1]),
    PassAndPlayPlayer(id: 'local_3', name: 'Player 3', avatar: AppConstants.canonicalAvatars[2]),
  ];

  // Deck tracking (non-repeating per category/custom key)
  String _deckKey = '';
  List<int> _sessionDeck = [];
  int _deckTotal = 0;

  // Match state
  int _round = 1;
  int _matchCount = 1;
  String _packWord = '';
  String _sigmaWord = '';
  List<String> _wordPair = const [];
  int _handoffIndex = 0;
  List<String> _turnOrder = [];
  String? _roundStartPlayerId;
  List<Map<String, dynamic>> _descriptions = [];
  List<List<Map<String, dynamic>>> _previousRounds = [];
  final Set<String> _readyToVote = {};
  List<String> _voterOrder = [];
  int _voterIndex = 0;
  final Map<String, String> _votes = {};
  Map<String, dynamic>? _lastVoteResult;
  String? _guessingGlitchId;
  Map<String, dynamic>? _glitchGuessResult;
  String? _winners;
  final Map<String, Map<String, dynamic>> _scoreboard = {};
  String? _errorMessage;
  bool _customWordsTouched = false;
  bool _disposed = false;

  PassAndPlayProvider() {
    _loadCustomWords();
  }

  Future<void> _loadCustomWords() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (_disposed || _customWordsTouched) return;
      final raw = prefs.getString('pnpCustomWords');
      if (raw != null && raw.isNotEmpty) {
        final decoded = jsonDecode(raw);
        if (decoded is List) {
          final sanitized = WordPacks.sanitizeCustomWords(decoded);
          if (!_customWordsTouched && sanitized.isNotEmpty) {
            _config = _config.copyWith(
              customWords: sanitized,
              customWordCount: sanitized.length,
            );
            notifyListeners();
          }
        }
      }
    } catch (_) {}
  }

  Future<void> _persistCustomWords(List<List<String>> words) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('pnpCustomWords', jsonEncode(words));
    } catch (_) {}
  }

  // Active phase timer (when > 0; null when Off = 0)
  Timer? _phaseTimer;
  int? _remainingSeconds;

  PassAndPlayPhase get phase => _phase;
  RoomConfig get config => _config;
  List<PassAndPlayPlayer> get players => List.unmodifiable(_players);
  int get round => _round;
  int get matchCount => _matchCount;
  List<String> get wordPair => List.unmodifiable(_wordPair);
  int get deckRemaining => _sessionDeck.length;
  int get deckTotal => _deckTotal;
  int get handoffIndex => _handoffIndex;
  List<String> get turnOrder => List.unmodifiable(_turnOrder);
  List<Map<String, dynamic>> get descriptions => List.unmodifiable(_descriptions);
  List<List<Map<String, dynamic>>> get previousRounds => List.unmodifiable(_previousRounds);
  Set<String> get readyToVote => Set.unmodifiable(_readyToVote);
  int get voterIndex => _voterIndex;
  List<String> get voterOrder => List.unmodifiable(_voterOrder);
  Map<String, dynamic>? get lastVoteResult => _lastVoteResult;
  String? get guessingGlitchId => _guessingGlitchId;
  Map<String, dynamic>? get glitchGuessResult => _glitchGuessResult;
  String? get winners => _winners;
  int? get remainingSeconds => _remainingSeconds;
  String? get errorMessage => _errorMessage;

  List<Map<String, dynamic>> get scoreboard {
    final list = _scoreboard.values.map((e) => Map<String, dynamic>.from(e)).toList();
    list.sort((a, b) {
      final pts = (b['points'] as int).compareTo(a['points'] as int);
      if (pts != 0) return pts;
      final wins = (b['wins'] as int).compareTo(a['wins'] as int);
      if (wins != 0) return wins;
      return (a['name'] as String).compareTo(b['name'] as String);
    });
    return list;
  }

  List<PassAndPlayPlayer> get alivePlayers =>
      _players.where((p) => p.isAlive).toList();

  PassAndPlayPlayer? get currentHandoffPlayer =>
      (_handoffIndex >= 0 && _handoffIndex < _players.length)
          ? _players[_handoffIndex]
          : null;

  PassAndPlayPlayer? get currentSpeaker {
    if (_turnOrder.isEmpty) return null;
    final id = _turnOrder.first;
    for (final p in _players) {
      if (p.id == id) return p;
    }
    return null;
  }

  PassAndPlayPlayer? get currentVoter {
    if (_voterIndex < 0 || _voterIndex >= _voterOrder.length) return null;
    final id = _voterOrder[_voterIndex];
    for (final p in _players) {
      if (p.id == id) return p;
    }
    return null;
  }

  PassAndPlayPlayer? get guessingGlitchPlayer {
    if (_guessingGlitchId == null) return null;
    for (final p in _players) {
      if (p.id == _guessingGlitchId) return p;
    }
    return null;
  }

  void addPlayer() {
    if (_players.length >= 12) return;
    final idx = _players.length;
    _players = [
      ..._players,
      PassAndPlayPlayer(
        id: 'local_${idx + 1}_${DateTime.now().microsecondsSinceEpoch}',
        name: 'Player ${idx + 1}',
        avatar: AppConstants.canonicalAvatars[idx % AppConstants.canonicalAvatars.length],
      ),
    ];
    _config = _config.bounded(_players.length);
    notifyListeners();
  }

  void removePlayer(int index) {
    if (_players.length <= 3 || index < 0 || index >= _players.length) return;
    final updated = List<PassAndPlayPlayer>.from(_players)..removeAt(index);
    _players = updated;
    _config = _config.bounded(_players.length);
    notifyListeners();
  }

  void updatePlayerName(int index, String name) {
    if (index < 0 || index >= _players.length) return;
    final updated = List<PassAndPlayPlayer>.from(_players);
    updated[index] = updated[index].copyWith(name: name);
    _players = updated;
    notifyListeners();
  }

  void updatePlayerAvatar(int index, String avatar) {
    if (index < 0 || index >= _players.length) return;
    final updated = List<PassAndPlayPlayer>.from(_players);
    updated[index] = updated[index].copyWith(avatar: Player.resolveAvatar(avatar));
    _players = updated;
    notifyListeners();
  }

  void updateConfig(RoomConfig next) {
    final sanitizedCustom = WordPacks.sanitizeCustomWords(next.customWords);
    if (!listEquals(
      sanitizedCustom.map((e) => e.join('::')).toList(),
      _config.customWords.map((e) => e.join('::')).toList(),
    )) {
      _customWordsTouched = true;
      _persistCustomWords(sanitizedCustom);
    }
    _config = next
        .copyWith(
          customWords: sanitizedCustom,
          customWordCount: sanitizedCustom.length,
        )
        .bounded(_players.length);
    notifyListeners();
  }

  void applyPreset(String preset) {
    _config = _config.applyPreset(preset, _players.length);
    notifyListeners();
  }

  List<String>? _drawWordPair() {
    final pairs = WordPacks.pairsForCategory(_config.category, _config.customWords);
    if (pairs.isEmpty) return null;

    final nextKey = _config.category == 'CUSTOM'
        ? 'CUSTOM:${jsonEncode(pairs)}'
        : '${_config.category}:${pairs.length}';
    if (_deckKey != nextKey || _sessionDeck.isEmpty) {
      _deckKey = nextKey;
      _deckTotal = pairs.length;
      _sessionDeck = List<int>.generate(pairs.length, (i) => i)..shuffle(_random);
    }

    final idx = _sessionDeck.removeLast();
    return pairs[idx];
  }

  bool startMatch({bool incrementMatch = false}) {
    _cancelTimer();
    _errorMessage = null;

    if (_players.length < 3) {
      _errorMessage = 'Need at least 3 players';
      notifyListeners();
      return false;
    }

    final sanitizedNames = <String>{};
    final normalizedPlayers = <PassAndPlayPlayer>[];
    for (int i = 0; i < _players.length; i++) {
      var name = _players[i].name.trim();
      final runes = name.runes.toList();
      if (runes.length > 24) {
        name = String.fromCharCodes(runes.take(24));
      }
      if (name.isEmpty) name = 'Player ${i + 1}';
      if (sanitizedNames.contains(name.toLowerCase())) {
        _errorMessage = 'Duplicate player name: $name';
        notifyListeners();
        return false;
      }
      sanitizedNames.add(name.toLowerCase());
      normalizedPlayers.add(_players[i].copyWith(name: name));
    }
    _players = normalizedPlayers;

    final pair = _drawWordPair();
    if (pair == null) {
      _errorMessage = 'Custom word pack has no valid pairs';
      notifyListeners();
      return false;
    }

    _config = _config.bounded(_players.length);
    final roles = <String>[
      for (int i = 0; i < _config.ucCount; i++) 'SIGMA',
      for (int i = 0; i < _config.mrWhiteCount; i++) 'GLITCH',
    ];
    while (roles.length < _players.length) {
      roles.add('PACK');
    }
    roles.shuffle(_random);

    final swap = _random.nextBool();
    _packWord = swap ? pair[0] : pair[1];
    _sigmaWord = swap ? pair[1] : pair[0];
    _wordPair = pair;

    _players = [
      for (int i = 0; i < _players.length; i++)
        _players[i].copyWith(
          role: roles[i],
          word: roles[i] == 'PACK'
              ? _packWord
              : (roles[i] == 'SIGMA' ? _sigmaWord : 'You are The gLiTcH'),
          isAlive: true,
          isEliminated: false,
        ),
    ];

    if (incrementMatch) {
      _matchCount++;
    } else {
      _matchCount = 1;
      _scoreboard.clear();
    }
    _round = 1;
    _descriptions = [];
    _previousRounds = [];
    _readyToVote.clear();
    _votes.clear();
    _lastVoteResult = null;
    _guessingGlitchId = null;
    _glitchGuessResult = null;
    _winners = null;

    // Pick Round 1 starting speaker (respecting firstSpeakerNeverGlitch)
    List<PassAndPlayPlayer> candidates = List.from(_players);
    if (_config.firstSpeakerNeverGlitch) {
      final nonGlitch = candidates.where((p) => p.role != 'GLITCH').toList();
      if (nonGlitch.isNotEmpty) {
        candidates = nonGlitch;
      }
    }
    final startPlayer = candidates[_random.nextInt(candidates.length)];
    _roundStartPlayerId = startPlayer.id;
    _turnOrder = _computeTurnOrder(startPlayer.id);

    _handoffIndex = 0;
    _phase = PassAndPlayPhase.cardHandoff;
    notifyListeners();
    return true;
  }

  List<String> _computeTurnOrder(String startPlayerId) {
    final startIdx = _players.indexWhere((p) => p.id == startPlayerId);
    final base = startIdx == -1 ? 0 : startIdx;
    final order = <String>[];
    for (int i = 0; i < _players.length; i++) {
      final p = _players[(base + i) % _players.length];
      if (p.isAlive) order.add(p.id);
    }
    return order;
  }

  void revealCurrentCard() {
    if (_phase != PassAndPlayPhase.cardHandoff) return;
    _phase = PassAndPlayPhase.cardReveal;
    notifyListeners();
  }

  void hideAndNextCard() {
    if (_phase != PassAndPlayPhase.cardReveal) return;
    if (_handoffIndex + 1 < _players.length) {
      _handoffIndex++;
      _phase = PassAndPlayPhase.cardHandoff;
    } else {
      _enterClueRound();
    }
    notifyListeners();
  }

  void _enterClueRound() {
    _phase = PassAndPlayPhase.clueRound;
    TtsService.instance.speak('Round $_round');
    _startTurnTimerIfConfigured();
  }

  void _startTurnTimerIfConfigured() {
    _cancelTimer();
    final sec = _config.turnTimerSeconds;
    if (sec <= 0) return;
    _startCountdown(sec, () {
      if (_phase == PassAndPlayPhase.clueRound && currentSpeaker != null) {
        submitClue('(Timed out)', isTimeout: true);
      }
    });
  }

  void submitClue(String text, {bool isTimeout = false}) {
    if (_phase != PassAndPlayPhase.clueRound) return;
    final speaker = currentSpeaker;
    if (speaker == null) return;
    _cancelTimer();

    final trimmed = text.trim();
    if (trimmed.isEmpty) return;

    _descriptions = [
      ..._descriptions,
      {
        'playerId': speaker.id,
        'name': speaker.name,
        'text': trimmed,
        'isVerbal': !isTimeout && _config.verbalMode && trimmed == '🎙️ Spoken aloud',
      },
    ];
    _turnOrder.removeAt(0);

    if (_turnOrder.isEmpty) {
      if (_config.discussionEnabled || _config.discussionTimerSeconds > 0) {
        _enterDiscussion();
      } else {
        _enterVotingHandoff();
      }
    } else {
      _startTurnTimerIfConfigured();
    }
    notifyListeners();
  }

  void markSpokenClue() {
    submitClue('🎙️ Spoken aloud');
  }

  void _enterDiscussion() {
    _cancelTimer();
    _readyToVote.clear();
    _phase = PassAndPlayPhase.discussion;
    final sec = _config.discussionTimerSeconds;
    if (sec > 0) {
      _startCountdown(sec, startVotingNow);
    }
  }

  void toggleReady(String playerId) {
    if (_phase != PassAndPlayPhase.discussion) return;
    if (_readyToVote.contains(playerId)) {
      _readyToVote.remove(playerId);
    } else {
      _readyToVote.add(playerId);
    }
    final aliveIds = alivePlayers.map((p) => p.id).toSet();
    if (aliveIds.isNotEmpty && _readyToVote.containsAll(aliveIds)) {
      startVotingNow();
      return;
    }
    notifyListeners();
  }

  void startVotingNow() {
    if (_phase != PassAndPlayPhase.discussion) return;
    _cancelTimer();
    _enterVotingHandoff();
    notifyListeners();
  }

  void _enterVotingHandoff() {
    _cancelTimer();
    _glitchGuessResult = null;
    _votes.clear();
    _voterOrder = alivePlayers.map((p) => p.id).toList();
    _voterIndex = 0;
    _phase = PassAndPlayPhase.voteHandoff;
  }

  void openVoterBallot() {
    if (_phase != PassAndPlayPhase.voteHandoff) return;
    _phase = PassAndPlayPhase.voteSelect;
    final sec = _config.voteTimerSeconds;
    if (sec > 0) {
      _startCountdown(sec, () => castVote('SKIP'));
    }
    notifyListeners();
  }

  void castVote(String targetId) {
    if (_phase != PassAndPlayPhase.voteSelect) return;
    final voter = currentVoter;
    if (voter == null) return;
    _cancelTimer();

    _votes[voter.id] = targetId;
    if (_voterIndex + 1 < _voterOrder.length) {
      _voterIndex++;
      _phase = PassAndPlayPhase.voteHandoff;
    } else {
      _resolveVoting();
    }
    notifyListeners();
  }

  void _resolveVoting() {
    _cancelTimer();
    final counts = <String, int>{};
    int skipCount = 0;

    final ballots = <Map<String, dynamic>>[];
    for (final entry in _votes.entries) {
      final voter = _players.firstWhere((p) => p.id == entry.key);
      String targetName = 'SKIP';
      if (entry.value == 'SKIP') {
        skipCount++;
      } else {
        counts[entry.value] = (counts[entry.value] ?? 0) + 1;
        targetName = _players.firstWhere((p) => p.id == entry.value).name;
      }
      ballots.add({
        'voterId': voter.id,
        'voterName': voter.name,
        'targetId': entry.value,
        'targetName': targetName,
      });
    }

    int maxVotes = 0;
    String? eliminatedId;
    bool tie = false;
    counts.forEach((id, count) {
      if (count > maxVotes) {
        maxVotes = count;
        eliminatedId = id;
        tie = false;
      } else if (count == maxVotes) {
        tie = true;
      }
    });

    if (skipCount >= maxVotes && skipCount > 0) {
      _lastVoteResult = {
        'round': _round,
        'result': 'Skipped',
        'eliminated': null,
        'ballots': ballots,
      };
    } else if (tie || eliminatedId == null) {
      _lastVoteResult = {
        'round': _round,
        'result': 'Tie',
        'eliminated': null,
        'ballots': ballots,
      };
    } else {
      PassAndPlayPlayer? eliminatedPlayer;
      _players = _players.map((p) {
        if (p.id == eliminatedId) {
          eliminatedPlayer = p.copyWith(isAlive: false, isEliminated: true);
          return eliminatedPlayer!;
        }
        return p;
      }).toList();

      if (eliminatedPlayer != null) {
        AudioService.instance.playEliminationSound(eliminatedPlayer!.role);
        _lastVoteResult = {
          'round': _round,
          'result': 'Eliminated',
          'eliminated': {
            'id': eliminatedPlayer!.id,
            'name': eliminatedPlayer!.name,
            'role': eliminatedPlayer!.role,
          },
          'ballots': ballots,
        };
      }
    }

    _phase = PassAndPlayPhase.voteResult;
  }

  void proceedFromVoteResult() {
    if (_phase != PassAndPlayPhase.voteResult) return;
    final elim = _lastVoteResult?['eliminated'];
    if (elim is Map && elim['role'] == 'GLITCH' && _config.glitchLastGuess) {
      _guessingGlitchId = elim['id']?.toString();
      _phase = PassAndPlayPhase.glitchGuess;
      final sec = _config.glitchGuessTimerSeconds;
      if (sec > 0) {
        _startCountdown(sec, () => skipGlitchGuess(timedOut: true));
      }
      notifyListeners();
      return;
    }
    _checkWinOrStartNextRound();
    notifyListeners();
  }

  void submitGlitchGuess(String guess) {
    if (_phase != PassAndPlayPhase.glitchGuess) return;
    final trimmed = guess.trim();
    if (trimmed.isEmpty) return;
    _cancelTimer();
    final glitch = guessingGlitchPlayer;
    final correct = trimmed.toLowerCase() == _packWord.toLowerCase();
    _glitchGuessResult = {
      'playerId': glitch?.id,
      'playerName': glitch?.name ?? 'The gLiTcH',
      'guess': trimmed,
      'correct': correct,
    };
    if (correct) {
      _finishGame('GLITCH');
    } else {
      _checkWinOrStartNextRound();
    }
    notifyListeners();
  }

  void skipGlitchGuess({bool timedOut = false}) {
    if (_phase != PassAndPlayPhase.glitchGuess) return;
    _cancelTimer();
    final glitch = guessingGlitchPlayer;
    _glitchGuessResult = {
      'playerId': glitch?.id,
      'playerName': glitch?.name ?? 'The gLiTcH',
      'guess': null,
      'correct': false,
      'timedOut': timedOut,
      'skipped': !timedOut,
    };
    _checkWinOrStartNextRound();
    notifyListeners();
  }

  String? checkWinCondition() {
    final alivePack = _players.where((p) => p.isAlive && p.role == 'PACK').length;
    final aliveSigmas = _players.where((p) => p.isAlive && p.role == 'SIGMA').length;
    final aliveGlitches = _players.where((p) => p.isAlive && p.role == 'GLITCH').length;
    final aliveImposters = aliveSigmas + aliveGlitches;

    if (aliveImposters == 0) return 'PACK';
    if (aliveImposters > alivePack || (aliveImposters == alivePack && alivePack == 1)) {
      return aliveSigmas > 0 ? 'SIGMA' : 'GLITCH';
    }
    return null;
  }

  void _checkWinOrStartNextRound() {
    final winner = checkWinCondition();
    if (winner != null) {
      _finishGame(winner);
      return;
    }

    if (_descriptions.isNotEmpty) {
      _previousRounds = [..._previousRounds, List.from(_descriptions)];
    }
    _descriptions = [];
    _votes.clear();
    _readyToVote.clear();
    _guessingGlitchId = null;
    _round++;

    // Rotate starting speaker to next alive player after previous round's starter
    String nextStartId = alivePlayers.first.id;
    if (_roundStartPlayerId != null) {
      final prevIdx = _players.indexWhere((p) => p.id == _roundStartPlayerId);
      if (prevIdx != -1) {
        for (int i = 1; i <= _players.length; i++) {
          final candidate = _players[(prevIdx + i) % _players.length];
          if (candidate.isAlive) {
            nextStartId = candidate.id;
            break;
          }
        }
      }
    }
    _roundStartPlayerId = nextStartId;
    _turnOrder = _computeTurnOrder(nextStartId);
    _enterClueRound();
  }

  void _finishGame(String winner) {
    _cancelTimer();
    _winners = winner;
    _guessingGlitchId = null;
    _phase = PassAndPlayPhase.gameOver;
    AudioService.instance.playWinSound(winner);

    // Canonical scoreboard formula (SPEC.md Section 5 Feature 12)
    for (final p in _players) {
      final entry = _scoreboard.putIfAbsent(p.name, () {
        return {
          'name': p.name,
          'avatar': p.avatar,
          'points': 0,
          'wins': 0,
          'gamesPlayed': 0,
        };
      });
      entry['avatar'] = p.avatar;
      entry['gamesPlayed'] = (entry['gamesPlayed'] as int) + 1;

      if (winner == 'PACK' && p.role == 'PACK') {
        entry['points'] = (entry['points'] as int) + (p.isAlive ? 2 : 1);
        entry['wins'] = (entry['wins'] as int) + 1;
      } else if (winner == 'SIGMA' && (p.role == 'SIGMA' || p.role == 'GLITCH')) {
        entry['points'] = (entry['points'] as int) + (p.isAlive ? 2 : 1);
        entry['wins'] = (entry['wins'] as int) + 1;
      } else if (winner == 'GLITCH') {
        if (p.role == 'GLITCH') {
          entry['points'] = (entry['points'] as int) + 3;
          entry['wins'] = (entry['wins'] as int) + 1;
        } else if (p.role == 'SIGMA') {
          entry['points'] = (entry['points'] as int) + 1;
        }
      }
    }
  }

  void nextMatch() {
    startMatch(incrementMatch: true);
  }

  void returnToSetup() {
    _cancelTimer();
    _phase = PassAndPlayPhase.setup;
    notifyListeners();
  }

  void _startCountdown(int seconds, VoidCallback onTimeout) {
    _cancelTimer();
    _remainingSeconds = seconds;
    _phaseTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_remainingSeconds == null) {
        timer.cancel();
        return;
      }
      if (_remainingSeconds! <= 1) {
        timer.cancel();
        _remainingSeconds = 0;
        onTimeout();
      } else {
        _remainingSeconds = _remainingSeconds! - 1;
        notifyListeners();
      }
    });
  }

  void _cancelTimer() {
    _phaseTimer?.cancel();
    _phaseTimer = null;
    _remainingSeconds = null;
  }

  @override
  void dispose() {
    _disposed = true;
    _cancelTimer();
    super.dispose();
  }
}
