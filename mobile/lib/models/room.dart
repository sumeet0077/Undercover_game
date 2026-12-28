import 'player.dart';
import 'room_config.dart';

export 'room_config.dart';

class Room {
  final String id;
  final String status;
  final String phase;
  final List<Player> players;
  final int currentTurnIndex;
  final String? roundStartPlayerId;
  final List<String> turnOrder;
  final List<Map<String, dynamic>> descriptions;
  final List<List<Map<String, dynamic>>> previousRounds;
  final Map<String, String> votes;
  final List<String> readyToVote;
  final Map<String, dynamic>? lastVoteBallots;
  final Map<String, dynamic>? glitchGuessState;
  final Map<String, dynamic>? glitchGuess;
  final int? phaseDeadline;
  final int? timerDuration;
  final Map<String, int>? deckStatus;
  final int round;
  final int matchCount;
  final RoomConfig config;
  final String? winners;
  final List<String>? wordPair;
  final List<Map<String, dynamic>> scoreboard;

  Room({
    required this.id,
    required this.status,
    required this.phase,
    required this.players,
    required this.currentTurnIndex,
    this.roundStartPlayerId,
    this.turnOrder = const [],
    required this.descriptions,
    required this.previousRounds,
    required this.votes,
    this.readyToVote = const [],
    this.lastVoteBallots,
    this.glitchGuessState,
    this.glitchGuess,
    this.phaseDeadline,
    this.timerDuration,
    this.deckStatus,
    required this.round,
    this.matchCount = 1,
    this.config = const RoomConfig(),
    this.winners,
    this.wordPair,
    this.scoreboard = const [],
  });

  factory Room.fromJson(Map<String, dynamic> json) {
    final playerList = json['players'] as List? ?? [];
    final List<Player> players = playerList
        .map((i) => Player.fromJson(Map<String, dynamic>.from(i as Map)))
        .toList();

    final descList = json['descriptions'] as List? ?? [];
    final List<Map<String, dynamic>> descriptions =
        descList.map((i) => Map<String, dynamic>.from(i as Map)).toList();

    final prevRoundsList = json['previousRounds'] as List? ?? [];
    final List<List<Map<String, dynamic>>> previousRounds = prevRoundsList.map((roundItem) {
      final roundList = roundItem as List;
      return roundList.map((desc) => Map<String, dynamic>.from(desc as Map)).toList();
    }).toList();

    final votesMap = json['votes'] as Map? ?? {};
    final Map<String, String> votes =
        votesMap.map((key, value) => MapEntry(key.toString(), value.toString()));

    final rawConfig = json['config'];
    final config = RoomConfig.fromJson(
      rawConfig is Map ? Map<String, dynamic>.from(rawConfig) : null,
    );

    final rawWordPair = json['wordPair'];
    final List<String>? wordPair = rawWordPair is List
        ? rawWordPair.map((e) => e.toString()).toList()
        : null;

    final rawTurnOrder = json['turnOrder'] as List? ?? const [];
    final turnOrder = rawTurnOrder.map((e) => e.toString()).toList();

    final rawReadyToVote = json['readyToVote'] as List? ?? const [];
    final readyToVote = rawReadyToVote.map((e) => e.toString()).toList();

    final rawBallots = json['lastVoteBallots'];
    final lastVoteBallots = rawBallots is Map ? Map<String, dynamic>.from(rawBallots) : null;

    final rawGlitchGuess = json['glitchGuessState'];
    final glitchGuessState =
        rawGlitchGuess is Map ? Map<String, dynamic>.from(rawGlitchGuess) : null;

    final rawGlitchGuessResult = json['glitchGuess'];
    final glitchGuess =
        rawGlitchGuessResult is Map ? Map<String, dynamic>.from(rawGlitchGuessResult) : null;

    final rawDeckStatus = json['deckStatus'];
    final Map<String, int>? deckStatus = rawDeckStatus is Map
        ? {
            'remaining': (rawDeckStatus['remaining'] as num?)?.toInt() ?? 0,
            'total': (rawDeckStatus['total'] as num?)?.toInt() ?? 0,
          }
        : null;

    final rawScoreboard = json['scoreboard'] as List? ?? const [];
    final scoreboard = rawScoreboard
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    return Room(
      id: (json['id'] ?? '').toString(),
      status: (json['status'] ?? 'LOBBY').toString(),
      phase: json['phase'] as String? ?? '',
      players: players,
      currentTurnIndex: (json['currentTurnIndex'] as num?)?.toInt() ?? 0,
      roundStartPlayerId: json['roundStartPlayerId']?.toString(),
      turnOrder: turnOrder,
      descriptions: descriptions,
      previousRounds: previousRounds,
      votes: votes,
      readyToVote: readyToVote,
      lastVoteBallots: lastVoteBallots,
      glitchGuessState: glitchGuessState,
      glitchGuess: glitchGuess,
      phaseDeadline: (json['phaseDeadline'] as num?)?.toInt(),
      timerDuration: (json['timerDuration'] as num?)?.toInt(),
      deckStatus: deckStatus,
      round: (json['round'] as num?)?.toInt() ?? 1,
      matchCount: (json['matchCount'] as num?)?.toInt() ?? 1,
      config: config,
      winners: json['winners'] as String?,
      wordPair: wordPair,
      scoreboard: scoreboard,
    );
  }

  Player? get currentPlayer {
    if (turnOrder.isNotEmpty) {
      final headId = turnOrder.first;
      for (final p in players) {
        if (p.id == headId) return p;
      }
    }
    if (players.isEmpty || currentTurnIndex < 0 || currentTurnIndex >= players.length) {
      return null;
    }
    return players[currentTurnIndex];
  }

  List<Player> get activePlayers => players.where((p) => !p.isSpectator).toList();
  List<Player> get alivePlayers => players.where((p) => p.isAlive && !p.isSpectator).toList();
  List<Player> get spectators => players.where((p) => p.isSpectator).toList();

  Player? findMe(String? socketId, String playerName) {
    if (socketId != null && socketId.isNotEmpty) {
      for (final p in players) {
        if (p.id == socketId) return p;
      }
    }
    if (playerName.isNotEmpty) {
      final lower = playerName.trim().toLowerCase();
      for (final p in players) {
        if (p.name.toLowerCase() == lower) return p;
      }
    }
    return null;
  }

  Room copyWith({
    String? id,
    String? status,
    String? phase,
    List<Player>? players,
    int? currentTurnIndex,
    String? roundStartPlayerId,
    List<String>? turnOrder,
    List<Map<String, dynamic>>? descriptions,
    List<List<Map<String, dynamic>>>? previousRounds,
    Map<String, String>? votes,
    List<String>? readyToVote,
    Map<String, dynamic>? lastVoteBallots,
    Map<String, dynamic>? glitchGuessState,
    bool clearGlitchGuessState = false,
    Map<String, dynamic>? glitchGuess,
    bool clearGlitchGuess = false,
    int? phaseDeadline,
    bool clearPhaseDeadline = false,
    int? timerDuration,
    bool clearTimerDuration = false,
    Map<String, int>? deckStatus,
    int? round,
    int? matchCount,
    RoomConfig? config,
    String? winners,
    List<String>? wordPair,
    List<Map<String, dynamic>>? scoreboard,
  }) {
    return Room(
      id: id ?? this.id,
      status: status ?? this.status,
      phase: phase ?? this.phase,
      players: players ?? this.players,
      currentTurnIndex: currentTurnIndex ?? this.currentTurnIndex,
      roundStartPlayerId: roundStartPlayerId ?? this.roundStartPlayerId,
      turnOrder: turnOrder ?? this.turnOrder,
      descriptions: descriptions ?? this.descriptions,
      previousRounds: previousRounds ?? this.previousRounds,
      votes: votes ?? this.votes,
      readyToVote: readyToVote ?? this.readyToVote,
      lastVoteBallots: lastVoteBallots ?? this.lastVoteBallots,
      glitchGuessState: clearGlitchGuessState ? null : (glitchGuessState ?? this.glitchGuessState),
      glitchGuess: clearGlitchGuess ? null : (glitchGuess ?? this.glitchGuess),
      phaseDeadline: clearPhaseDeadline ? null : (phaseDeadline ?? this.phaseDeadline),
      timerDuration: clearTimerDuration ? null : (timerDuration ?? this.timerDuration),
      deckStatus: deckStatus ?? this.deckStatus,
      round: round ?? this.round,
      matchCount: matchCount ?? this.matchCount,
      config: config ?? this.config,
      winners: winners ?? this.winners,
      wordPair: wordPair ?? this.wordPair,
      scoreboard: scoreboard ?? this.scoreboard,
    );
  }
}
