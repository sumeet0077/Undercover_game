import 'dart:async';
import 'dart:convert';
import 'dart:io' as io;
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../core/constants.dart';
import '../data/word_packs.dart';
import '../models/player.dart';
import '../models/room.dart';
import '../services/audio_service.dart';
import '../services/socket_service.dart';
import '../services/tts_service.dart';

class GameProvider extends ChangeNotifier {
  final SocketService _socketService;

  Room? _room;
  String _playerName = '';
  dynamic _myAvatar = 0;
  String _serverUrl = AppConstants.defaultBaseUrl;
  String? _sessionToken;
  String? _myRole;
  String? _myWord;
  bool _isLoading = false;
  String? _errorMessage;
  String? _pendingInviteRoomId;
  String? _pendingInviteServerUrl;
  bool _wasKicked = false;

  // Lifecycle & bootstrap guards
  late final Future<void> _initFuture;
  final List<MapEntry<String, Function(dynamic)>> _boundListeners = [];
  bool _disposed = false;
  bool _playerNameOverridden = false;
  bool _serverUrlOverridden = false;
  bool _customWordsOverridden = false;
  bool _syncedPlayingViaFullSync = false;

  // Parity & Feature state
  Map<String, dynamic>? _eliminatedInfo;
  Map<String, dynamic>? _glitchGuessPrompt;
  final Map<String, String> _typingPlayers = {};
  final Map<String, Timer> _typingPlayerTimers = {};
  String? _myConfirmedVoteTarget;
  final List<Map<String, dynamic>> _reactions = [];
  Map<String, dynamic>? _gameResult;
  List<List<String>> _customWords = [];
  int _gameStartSeq = 0;
  int _clockOffsetMs = 0;
  int _latency = 0;
  Timer? _latencyTimer;
  Timer? _typingDebounceTimer;
  Timer? _errorClearTimer;
  Timer? _votingResultTimer;
  Timer? _eliminationAudioTimer;
  final List<Timer> _reactionTimers = [];
  bool _isLocallyTyping = false;

  Room? get room => _room;
  String get playerName => _playerName;
  dynamic get myAvatar => _myAvatar;
  String get myAvatarDisplay => Player.resolveAvatar(_myAvatar);
  String get serverUrl => _serverUrl;
  String? get sessionToken => _sessionToken;
  String? get myRole => _myRole;
  String? get myWord => _myWord;
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;
  String? get pendingInviteRoomId => _pendingInviteRoomId;
  String? get pendingInviteServerUrl => _pendingInviteServerUrl;
  bool get wasKicked => _wasKicked;

  Map<String, dynamic>? get eliminatedInfo => _eliminatedInfo;
  Map<String, dynamic>? get glitchGuessPrompt => _glitchGuessPrompt;
  Map<String, String> get typingPlayers => Map.unmodifiable(_typingPlayers);
  String? get typingPlayerId => _typingPlayers.isNotEmpty ? _typingPlayers.keys.last : null;
  String? get typingPlayerName => _typingPlayers.isNotEmpty ? _typingPlayers.values.last : null;
  bool get isTyping => _typingPlayers.isNotEmpty;
  String? get myConfirmedVoteTarget => _myConfirmedVoteTarget;
  List<Map<String, dynamic>> get reactions => _reactions;
  Map<String, dynamic>? get gameResult => _gameResult;
  List<List<String>> get customWords => List.unmodifiable(_customWords);
  int get gameStartSeq => _gameStartSeq;
  int get clockOffsetMs => _clockOffsetMs;
  int get serverNowMs => DateTime.now().millisecondsSinceEpoch + _clockOffsetMs;
  bool get sfxMuted => AudioService.instance.isMuted;
  bool get ttsMuted => TtsService.instance.isMuted;

  int? get remainingSeconds {
    final deadline = _room?.phaseDeadline;
    if (deadline == null || deadline <= 0) return null;
    final diffMs = deadline - serverNowMs;
    return (diffMs / 1000).ceil().clamp(0, 9999);
  }

  bool get isConnected => _socketService.isConnected;
  String? get socketId => _socketService.socketId;
  int get latency => _latency;

  static String _capPlayerName(String raw) {
    final trimmed = raw.trim();
    final runes = trimmed.runes.toList();
    if (runes.length <= 24) return trimmed;
    return String.fromCharCodes(runes.take(24));
  }

  GameProvider({SocketService? socketService})
      : _socketService = socketService ?? SocketService() {
    _initSocketListeners();
    _initFuture = _bootstrap();
  }

  Future<void> _bootstrap() async {
    await _loadLocalState();
    if (_disposed) return;
    _socketService.initSocket(url: _serverUrl);
  }

  Future<void> _loadLocalState() async {
    await AudioService.instance.init();
    await TtsService.instance.loadMutePreference();

    final prefs = await SharedPreferences.getInstance();
    if (_disposed) return;

    if (!_playerNameOverridden) {
      _playerName = _capPlayerName(prefs.getString('playerName') ?? '');
    }
    _sessionToken ??= prefs.getString('sessionToken');

    final savedAvatarStr = prefs.getString('playerAvatar');
    if (savedAvatarStr != null && savedAvatarStr.isNotEmpty) {
      _myAvatar = int.tryParse(savedAvatarStr) ?? savedAvatarStr;
    }

    if (!_serverUrlOverridden) {
      final savedServerUrl = prefs.getString('serverUrl');
      if (savedServerUrl != null && savedServerUrl.trim().isNotEmpty) {
        _serverUrl = savedServerUrl.trim().replaceAll(RegExp(r'/+$'), '');
      }
    }

    if (!_customWordsOverridden) {
      final savedCustomJson = prefs.getString('customWords');
      if (savedCustomJson != null && savedCustomJson.isNotEmpty) {
        try {
          final decoded = jsonDecode(savedCustomJson);
          if (decoded is List) {
            _customWords = WordPacks.sanitizeCustomWords(decoded);
          }
        } catch (_) {}
      }
    }

    notifyListeners();
  }

  Future<void> setPlayerName(String name) async {
    _playerNameOverridden = true;
    _playerName = _capPlayerName(name);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('playerName', _playerName);
    notifyListeners();
  }

  Future<void> setMyAvatar(dynamic avatar) async {
    _myAvatar = avatar;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('playerAvatar', avatar.toString());
    if (_room != null) {
      _socketService.emit(AppConstants.emitUpdateAvatar, {
        'roomId': _room!.id,
        'avatar': avatar,
      });
    }
    notifyListeners();
  }

  Future<void> setServerUrl(String url) async {
    final normalized = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (normalized.isEmpty) return;
    _serverUrlOverridden = true;
    _serverUrl = normalized;
    _syncedPlayingViaFullSync = false;
    _room = null;
    _myRole = null;
    _myWord = null;
    _gameResult = null;
    _eliminatedInfo = null;
    _clearTransientRoundState();
    _latency = 0;

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('serverUrl', normalized);
    await _clearSavedSession();
    _socketService.reconnectTo(normalized);
    notifyListeners();
  }

  Future<void> saveCustomWords(List<List<String>> pairs) async {
    _customWordsOverridden = true;
    _customWords = WordPacks.sanitizeCustomWords(pairs);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('customWords', jsonEncode(_customWords));
    notifyListeners();
  }

  Future<void> toggleSfxMute() async {
    await AudioService.instance.toggleMute();
    notifyListeners();
  }

  Future<void> toggleTtsMute() async {
    await TtsService.instance.toggleMute();
    notifyListeners();
  }

  void setPendingInvite(String? roomId, {String? serverUrl}) {
    bool changed = false;
    if (roomId != null && roomId.trim().isNotEmpty) {
      _pendingInviteRoomId = roomId.trim().toUpperCase();
      changed = true;
    }
    if (serverUrl != null && serverUrl.trim().isNotEmpty) {
      final normalized = serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
      final uri = Uri.tryParse(normalized);
      if (uri != null &&
          (uri.scheme.toLowerCase() == 'http' || uri.scheme.toLowerCase() == 'https') &&
          uri.host.isNotEmpty &&
          normalized != _serverUrl) {
        _pendingInviteServerUrl = normalized;
        changed = true;
      }
    }
    if (changed) {
      notifyListeners();
    }
  }

  void setPendingInviteRoomId(String? roomId) {
    setPendingInvite(roomId);
  }

  String? consumePendingInviteRoomId() {
    final val = _pendingInviteRoomId;
    _pendingInviteRoomId = null;
    return val;
  }

  Future<void> confirmPendingInviteServer() async {
    final nextServer = _pendingInviteServerUrl;
    _pendingInviteServerUrl = null;
    if (nextServer != null && nextServer.isNotEmpty) {
      await setServerUrl(nextServer);
    } else {
      notifyListeners();
    }
  }

  void dismissPendingInviteServer() {
    if (_pendingInviteServerUrl != null) {
      _pendingInviteServerUrl = null;
      notifyListeners();
    }
  }

  void clearKicked() {
    _wasKicked = false;
  }

  void clearError() {
    _errorClearTimer?.cancel();
    _errorClearTimer = null;
    if (_errorMessage != null) {
      _errorMessage = null;
      notifyListeners();
    }
  }

  void _updateClockOffset(dynamic serverNowRaw) {
    if (serverNowRaw is num) {
      _clockOffsetMs = serverNowRaw.toInt() - DateTime.now().millisecondsSinceEpoch;
    }
  }

  void _clearTypingPlayers() {
    for (final timer in _typingPlayerTimers.values) {
      timer.cancel();
    }
    _typingPlayerTimers.clear();
    _typingPlayers.clear();
  }

  void _clearTransientRoundState() {
    _eliminationAudioTimer?.cancel();
    _eliminationAudioTimer = null;
    _clearTypingPlayers();
    _myConfirmedVoteTarget = null;
    _glitchGuessPrompt = null;
  }

  void _applyRoomState(Room nextRoom) {
    if (nextRoom.status != 'PLAYING') {
      _syncedPlayingViaFullSync = false;
    }
    _room = nextRoom;
    _isLoading = false;
    if (nextRoom.status == 'LOBBY') {
      _myRole = null;
      _myWord = null;
      _gameResult = null;
      _eliminatedInfo = null;
      _clearTransientRoundState();
    } else if (nextRoom.status == 'PLAYING') {
      _gameResult = null;
    }
    if (nextRoom.phase != 'GLITCH_GUESS') {
      _glitchGuessPrompt = null;
    } else if (nextRoom.glitchGuessState != null) {
      _glitchGuessPrompt = Map<String, dynamic>.from(nextRoom.glitchGuessState!);
    }
    if (nextRoom.phase != 'VOTING') {
      _myConfirmedVoteTarget = null;
    } else if (_myConfirmedVoteTarget != null) {
      final myId = nextRoom.findMe(socketId, _playerName)?.id ?? socketId;
      if (myId == null || !nextRoom.votes.containsKey(myId)) {
        _myConfirmedVoteTarget = null;
      }
    }
  }

  void _listen(String event, Function(dynamic) handler) {
    _boundListeners.add(MapEntry(event, handler));
    _socketService.on(event, handler);
  }

  void _initSocketListeners() {
    _listen(AppConstants.onRoomUpdate, (data) {
      if (data is Map) {
        _applyRoomState(Room.fromJson(Map<String, dynamic>.from(data)));
        notifyListeners();
      }
    });

    _listen(AppConstants.onFullSync, (data) {
      if (data is Map && data['room'] is Map) {
        _updateClockOffset(data['timestamp']);
        final parsedRoom = Room.fromJson(Map<String, dynamic>.from(data['room'] as Map));
        _syncedPlayingViaFullSync = parsedRoom.status == 'PLAYING';
        _applyRoomState(parsedRoom);
        notifyListeners();
      }
    });

    _listen(AppConstants.onUpdateDescriptions, (data) {
      if (_room != null && data is List) {
        final descs = data.map((i) => Map<String, dynamic>.from(i as Map)).toList();
        _room = _room!.copyWith(descriptions: descs);
        notifyListeners();
      }
    });

    _listen(AppConstants.onRoomCreated, (data) {
      if (data is Map) {
        _wasKicked = false;
        if (data['sessionToken'] != null && data['sessionToken'].toString().isNotEmpty) {
          _sessionToken = data['sessionToken'].toString();
          _saveSessionToken(_sessionToken!);
        }
        if (data['roomId'] != null) {
          _saveRoomId(data['roomId'].toString());
        }
        if (data['room'] is Map) {
          _applyRoomState(Room.fromJson(Map<String, dynamic>.from(data['room'] as Map)));
          notifyListeners();
        }
      }
    });

    _listen(AppConstants.onYourInfo, (data) {
      if (data is Map) {
        _myRole = data['role'] as String?;
        _myWord = data['word'] as String?;
        _gameResult = null;
        _eliminatedInfo = null;
        _glitchGuessPrompt = null;
        _myConfirmedVoteTarget = null;
        notifyListeners();
      }
    });

    _listen(AppConstants.onConnect, (_) async {
      _errorMessage = null;
      _isLoading = false;
      notifyListeners();
      _startHeartbeat();
      await _initFuture;
      if (_disposed) return;
      if (_room != null || (_playerName.isNotEmpty && (_sessionToken?.isNotEmpty ?? false))) {
        await rejoinGame();
      }
    });

    _listen(AppConstants.onReconnect, (_) {
      _startHeartbeat();
      notifyListeners();
    });

    _listen(AppConstants.onConnectError, (data) {
      _errorMessage = 'Connection Error: $data';
      _isLoading = false;
      notifyListeners();
    });

    _listen(AppConstants.onConnectTimeout, (data) {
      _errorMessage = 'Connection Timeout';
      _isLoading = false;
      notifyListeners();
    });

    _listen(AppConstants.onError, (data) {
      final msg = data.toString();
      _setTimedError(msg);
      _isLoading = false;
      _syncedPlayingViaFullSync = false;
      if (_room == null) {
        _clearSavedSession();
      }
      notifyListeners();
    });

    _listen(AppConstants.onDisconnect, (_) {
      _stopHeartbeat();
      notifyListeners();
    });

    _listen(AppConstants.onTimerSync, (data) {
      if (data is Map) {
        _updateClockOffset(data['serverNow']);
        if (_room != null) {
          final deadline = (data['phaseDeadline'] as num?)?.toInt();
          final duration = (data['timerDuration'] as num?)?.toInt();
          Map<String, dynamic>? updatedGlitchState = _room!.glitchGuessState;
          if (data.containsKey('paused') || data.containsKey('graceDeadline')) {
            final base = Map<String, dynamic>.from(
              _room!.glitchGuessState ?? _glitchGuessPrompt ?? const {},
            );
            if (data.containsKey('paused')) {
              base['paused'] = data['paused'] == true;
            }
            if (data.containsKey('graceDeadline')) {
              base['graceDeadline'] = (data['graceDeadline'] as num?)?.toInt();
            }
            updatedGlitchState = base;
            _glitchGuessPrompt = Map<String, dynamic>.from(base);
          }
          _room = _room!.copyWith(
            phaseDeadline: deadline,
            clearPhaseDeadline: deadline == null,
            timerDuration: duration,
            clearTimerDuration: duration == null,
            glitchGuessState: updatedGlitchState,
          );
          notifyListeners();
        }
      }
    });

    _listen(AppConstants.onVotingResult, (data) {
      if (data is Map) {
        final payload = Map<String, dynamic>.from(data);
        _eliminatedInfo = payload;
        notifyListeners();
        _votingResultTimer?.cancel();
        _votingResultTimer = Timer(const Duration(seconds: 5), () {
          if (_eliminatedInfo == payload) {
            _eliminatedInfo = null;
            notifyListeners();
          }
        });
        _eliminationAudioTimer?.cancel();
        final eliminated = payload['eliminated'];
        if (eliminated is Map) {
          final role = eliminated['role']?.toString();
          _eliminationAudioTimer = Timer(const Duration(milliseconds: 80), () {
            AudioService.instance.playEliminationSound(role);
          });
        }
      }
    });

    _listen(AppConstants.onGlitchGuessPrompt, (data) {
      if (data is Map) {
        _votingResultTimer?.cancel();
        _eliminationAudioTimer?.cancel();
        _eliminatedInfo = null; // Immediately dismiss/supersede voting_result overlay (F5)
        final prompt = Map<String, dynamic>.from(data);
        _glitchGuessPrompt = prompt;
        if (_room != null) {
          final deadline = (data['phaseDeadline'] as num?)?.toInt();
          final duration = (data['timerDuration'] as num?)?.toInt();
          _room = _room!.copyWith(
            phase: 'GLITCH_GUESS',
            glitchGuessState: prompt,
            phaseDeadline: deadline ?? _room!.phaseDeadline,
            timerDuration: duration ?? _room!.timerDuration,
          );
        }
        notifyListeners();
      }
    });

    _listen(AppConstants.onGlitchGuessResult, (data) {
      _glitchGuessPrompt = null;
      if (data is Map) {
        final guessedCorrectly = data['correct'] == true;
        final guess = (data['guess']?.toString() ?? '').trim();
        final playerName = data['playerName']?.toString() ?? 'The gLiTcH';
        final timedOut = data['timedOut'] == true;
        final skipped = data['skipped'] == true;
        final disconnected = data['disconnected'] == true;
        final kicked = data['kicked'] == true;

        final String msg;
        if (guessedCorrectly) {
          msg = '$playerName guessed "$guess" — CORRECT!';
        } else if (skipped) {
          msg = disconnected
              ? '$playerName disconnected — gLiTcH guess skipped by host.'
              : '$playerName skipped the Pack word guess.';
        } else if (timedOut) {
          msg = disconnected
              ? '$playerName did not reconnect in time — gLiTcH guess missed.'
              : '$playerName ran out of time to guess the Pack word.';
        } else if (kicked) {
          msg = '$playerName was removed during the gLiTcH guess.';
        } else if (disconnected) {
          msg = '$playerName disconnected during the gLiTcH guess.';
        } else if (guess.isNotEmpty) {
          msg = '$playerName missed the Pack word ($guess).';
        } else {
          msg = '$playerName missed the Pack word.';
        }
        _setTimedError(msg);
      }
      notifyListeners();
    });

    _listen(AppConstants.onPlayerTyping, (data) {
      if (data is Map) {
        final pid = data['playerId']?.toString();
        final pname = data['playerName']?.toString() ?? 'Someone';
        final typing = data['isTyping'] == true;
        if (pid != null && pid.isNotEmpty) {
          _typingPlayerTimers.remove(pid)?.cancel();
          if (typing) {
            _typingPlayers[pid] = pname;
            _typingPlayerTimers[pid] = Timer(const Duration(seconds: 3), () {
              _typingPlayerTimers.remove(pid);
              if (_typingPlayers.remove(pid) != null) {
                notifyListeners();
              }
            });
          } else {
            _typingPlayers.remove(pid);
          }
          notifyListeners();
        }
      }
    });

    _listen(AppConstants.onReceiveReaction, (data) {
      if (data is Map) {
        final reaction = {
          'id': data['id'],
          'emoji': data['emoji'],
          'senderName': data['senderName'],
          'left': (DateTime.now().millisecondsSinceEpoch % 80) + 10,
        };
        _reactions.add(reaction);
        notifyListeners();
        late final Timer timer;
        timer = Timer(const Duration(seconds: 2), () {
          _reactionTimers.remove(timer);
          _reactions.removeWhere((r) => r['id'] == reaction['id']);
          notifyListeners();
        });
        _reactionTimers.add(timer);
      }
    });

    _listen(AppConstants.onGameOver, (data) {
      if (data is Map) {
        _eliminationAudioTimer?.cancel();
        AudioService.instance.playWinSound(data['winners']?.toString());
        _gameResult = {
          'winners': data['winners'],
          'allRoles': data['allRoles'],
          if (data['wordPair'] != null) 'wordPair': data['wordPair'],
          if (data['scoreboard'] != null) 'scoreboard': data['scoreboard'],
          if (data['glitchGuess'] != null) 'glitchGuess': data['glitchGuess'],
        };
        _eliminatedInfo = null;
        _glitchGuessPrompt = null;
        _myConfirmedVoteTarget = null;
        notifyListeners();
      }
    });

    _listen(AppConstants.onNotification, (data) {
      if (data is Map && data['message'] != null) {
        _setTimedError(data['message'].toString());
        notifyListeners();
      }
    });

    _listen(AppConstants.onPhaseChange, (data) {
      if (_room != null && data is Map && data['phase'] != null) {
        final nextPhase = data['phase'].toString();
        _room = _room!.copyWith(phase: nextPhase);
        _clearTypingPlayers();
        if (nextPhase != 'VOTING') {
          _myConfirmedVoteTarget = null;
        }
        if (nextPhase != 'GLITCH_GUESS') {
          _glitchGuessPrompt = null;
        }
        notifyListeners();
      }
    });

    _listen(AppConstants.onNextTurn, (data) {
      if (_room != null && data is Map && data['currentTurn'] != null) {
        final nextPlayerId = data['currentTurn'].toString();
        final index = _room!.players.indexWhere((p) => p.id == nextPlayerId);
        final updatedOrder = List<String>.from(_room!.turnOrder);
        if (updatedOrder.isNotEmpty && updatedOrder.first != nextPlayerId) {
          updatedOrder.remove(nextPlayerId);
          updatedOrder.insert(0, nextPlayerId);
        }
        final deadline = (data['phaseDeadline'] as num?)?.toInt();
        final duration = (data['timerDuration'] as num?)?.toInt();
        _room = _room!.copyWith(
          currentTurnIndex: index != -1 ? index : _room!.currentTurnIndex,
          turnOrder: updatedOrder,
          phaseDeadline: deadline ?? _room!.phaseDeadline,
          timerDuration: duration ?? _room!.timerDuration,
        );
        notifyListeners();
      }
    });

    _listen(AppConstants.onNewRound, (data) {
      if (_room != null) {
        _clearTransientRoundState();
        _eliminatedInfo = null;
        if (data is Map && data['phase'] != null) {
          _room = _room!.copyWith(phase: data['phase'].toString());
        }
        requestSync();
        notifyListeners();
      }
    });

    _listen(AppConstants.onUpdateVotes, (data) {
      if (_room != null && data is Map && data['votes'] is Map) {
        final newVotes = Map<String, String>.from(
          (data['votes'] as Map).map((k, v) => MapEntry(k.toString(), v.toString())),
        );
        _room = _room!.copyWith(votes: newVotes);
        if (_myConfirmedVoteTarget != null) {
          final myId = _room!.findMe(socketId, _playerName)?.id ?? socketId;
          if (myId == null || !newVotes.containsKey(myId)) {
            _myConfirmedVoteTarget = null;
          }
        }
        notifyListeners();
      }
    });

    _listen(AppConstants.onGameStarted, (data) {
      if (_room != null && data is Map) {
        final wasSyncedPlaying = _syncedPlayingViaFullSync;
        _syncedPlayingViaFullSync = false;
        final currentTurnId = data['currentTurn']?.toString();
        final idx = currentTurnId != null
            ? _room!.players.indexWhere((p) => p.id == currentTurnId)
            : 0;
        final deadline = (data['phaseDeadline'] as num?)?.toInt();
        final duration = (data['timerDuration'] as num?)?.toInt();
        _gameStartSeq++;
        if (wasSyncedPlaying) {
          _room = _room!.copyWith(
            status: (data['status'] ?? 'PLAYING').toString(),
            phase: data['phase']?.toString() ?? _room!.phase,
            currentTurnIndex: currentTurnId != null && idx >= 0
                ? idx
                : _room!.currentTurnIndex,
            phaseDeadline: deadline ?? _room!.phaseDeadline,
            timerDuration: duration ?? _room!.timerDuration,
          );
          _gameResult = null;
          _eliminatedInfo = null;
        } else {
          _room = _room!.copyWith(
            status: (data['status'] ?? 'PLAYING').toString(),
            phase: data['phase']?.toString() ?? 'DESCRIPTION',
            currentTurnIndex: idx >= 0 ? idx : 0,
            turnOrder: currentTurnId != null ? [currentTurnId] : const [],
            descriptions: const [],
            previousRounds: const [],
            votes: const {},
            readyToVote: const [],
            round: 1,
            phaseDeadline: deadline,
            clearPhaseDeadline: deadline == null,
            timerDuration: duration,
            clearTimerDuration: duration == null,
            clearGlitchGuessState: true,
            clearGlitchGuess: true,
          );
          _gameResult = null;
          _eliminatedInfo = null;
          _clearTransientRoundState();
        }
        notifyListeners();
      }
    });

    _listen(AppConstants.onRoomDestroyed, (_) {
      _setTimedError('Room was ended by the host');
      _syncedPlayingViaFullSync = false;
      _room = null;
      _myRole = null;
      _myWord = null;
      _gameResult = null;
      _eliminatedInfo = null;
      _clearTransientRoundState();
      _clearSavedSession();
      notifyListeners();
    });

    _listen(AppConstants.onPlayerDisconnected, (data) {
      _setTimedError('$data disconnected');
      notifyListeners();
    });

    _listen(AppConstants.onKickedFromRoom, (data) {
      String msg = 'You were removed from this room';
      if (data is Map) {
        final raw = data['reason'] ?? data['message'];
        if (raw != null && raw.toString().trim().isNotEmpty) {
          msg = raw.toString();
        }
      }
      _wasKicked = true;
      _syncedPlayingViaFullSync = false;
      _setTimedError(msg, duration: const Duration(seconds: 4));
      _room = null;
      _myRole = null;
      _myWord = null;
      _gameResult = null;
      _eliminatedInfo = null;
      _clearTransientRoundState();
      _isLoading = false;
      _clearSavedSession();
      notifyListeners();
    });

    _listen(AppConstants.onPlayerKicked, (data) {
      String name = 'A player';
      if (data is Map) {
        final raw = data['playerName'] ?? data['name'];
        if (raw != null && raw.toString().trim().isNotEmpty) {
          name = raw.toString();
        }
      }
      _setTimedError('$name was removed from the room');
      notifyListeners();
    });

    _listen(AppConstants.onVoteConfirmed, (data) {
      if (data is Map && data['targetId'] != null) {
        _myConfirmedVoteTarget = data['targetId'].toString();
        notifyListeners();
      }
    });

    _listen(AppConstants.onRejoinFailed, (data) {
      _errorMessage = 'Rejoin failed: $data';
      _syncedPlayingViaFullSync = false;
      _room = null;
      _myRole = null;
      _myWord = null;
      _gameResult = null;
      _eliminatedInfo = null;
      _clearTransientRoundState();
      _isLoading = false;
      _clearSavedSession();
      notifyListeners();
    });

    _listen(AppConstants.onLeftRoomSuccess, (_) {
      _syncedPlayingViaFullSync = false;
      _room = null;
      _myRole = null;
      _myWord = null;
      _gameResult = null;
      _eliminatedInfo = null;
      _clearTransientRoundState();
      _clearSavedSession();
      notifyListeners();
    });

    _listen(AppConstants.onPlayerJoined, (data) {
      if (_room != null && data is Map && data['player'] is Map) {
        final newPlayer = Player.fromJson(Map<String, dynamic>.from(data['player'] as Map));
        if (!_room!.players.any((p) => p.id == newPlayer.id)) {
          final updatedPlayers = List<Player>.from(_room!.players)..add(newPlayer);
          _room = _room!.copyWith(players: updatedPlayers);
          notifyListeners();
        }
      }
    });
  }

  Future<void> _saveRoomId(String roomId) async {
    final prefs = await SharedPreferences.getInstance();
    if (roomId.isEmpty) {
      await prefs.remove('lastRoomId');
    } else {
      await prefs.setString('lastRoomId', roomId);
    }
  }

  Future<void> _saveSessionToken(String token) async {
    final prefs = await SharedPreferences.getInstance();
    if (token.isEmpty) {
      await prefs.remove('sessionToken');
    } else {
      await prefs.setString('sessionToken', token);
    }
  }

  Future<void> _clearSavedSession() async {
    _sessionToken = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('lastRoomId');
    await prefs.remove('sessionToken');
  }

  // --- ACTIONS ---

  void createRoom() {
    final cleanName = _capPlayerName(_playerName);
    if (cleanName.isEmpty) return;
    _playerName = cleanName;
    _wasKicked = false;
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    _socketService.emit(AppConstants.emitCreateRoom, {
      'playerName': cleanName,
      'avatar': _myAvatar,
    });
  }

  void joinRoom(String roomId) {
    final cleanName = _capPlayerName(_playerName);
    final cleanRoomId = roomId.trim().toUpperCase();
    if (cleanName.isEmpty || cleanRoomId.isEmpty) return;
    _playerName = cleanName;
    _wasKicked = false;
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    _socketService.emit(AppConstants.emitJoinRoom, {
      'roomId': cleanRoomId,
      'playerName': cleanName,
      'avatar': _myAvatar,
    });
  }

  Future<void> rejoinGame() async {
    await _initFuture;
    if (_disposed) return;
    final prefs = await SharedPreferences.getInstance();
    final lastRoomId = prefs.getString('lastRoomId');
    final token = _sessionToken ?? prefs.getString('sessionToken');
    if (lastRoomId != null &&
        lastRoomId.isNotEmpty &&
        _playerName.isNotEmpty &&
        token != null &&
        token.isNotEmpty) {
      _isLoading = true;
      notifyListeners();
      _socketService.emit(AppConstants.emitRejoinGame, {
        'roomId': lastRoomId,
        'playerName': _playerName,
        'sessionToken': token,
      });
    }
  }

  void updateConfig(RoomConfig config) {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitUpdateConfig, {
      'roomId': _room!.id,
      'config': config.toJson(),
    });
  }

  void updateAvatar(dynamic avatar) {
    setMyAvatar(avatar);
  }

  void startGame(int ucCount, int mrWhiteCount, bool showRole) {
    if (_room == null) return;
    final config = _room!.config.copyWith(
      ucCount: ucCount,
      mrWhiteCount: mrWhiteCount,
      showRole: showRole,
    );
    startGameWithConfig(config);
  }

  void startGameWithConfig(RoomConfig config) {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitStartGame, {
      'roomId': _room!.id,
      'config': config.toJson(),
    });
  }

  void submitDescription(String description) {
    if (_room == null) return;
    stopTyping();
    _socketService.emit(AppConstants.emitSubmitDescription, {
      'roomId': _room!.id,
      'description': description,
    });
  }

  void advanceVerbalTurn() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitAdvanceVerbalTurn, {
      'roomId': _room!.id,
    });
  }

  void toggleReadyVote() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitToggleReadyVote, {
      'roomId': _room!.id,
    });
  }

  void forceStartVote() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitForceStartVote, {
      'roomId': _room!.id,
    });
  }

  void submitVote(String targetId) {
    if (_room == null) return;
    _myConfirmedVoteTarget = targetId;
    _socketService.emit(AppConstants.emitSubmitVote, {
      'roomId': _room!.id,
      'targetId': targetId,
    });
    notifyListeners();
  }

  void submitGlitchGuess(String guess) {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitSubmitGlitchGuess, {
      'roomId': _room!.id,
      'guess': guess,
    });
  }

  void skipGlitchGuess() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitSkipGlitchGuess, {
      'roomId': _room!.id,
    });
  }

  void kickPlayer(String targetId) {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitKickPlayer, {
      'roomId': _room!.id,
      'targetId': targetId,
    });
  }

  void transferHost(String targetId) {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitTransferHost, {
      'roomId': _room!.id,
      'targetId': targetId,
    });
  }

  void rematch() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitRematch, {'roomId': _room!.id});
  }

  void onClueInputChanged(String text) {
    if (_room == null) return;
    if (text.trim().isEmpty) {
      stopTyping();
      return;
    }
    if (!_isLocallyTyping) {
      _isLocallyTyping = true;
      _socketService.emit(AppConstants.emitTypingStart, {'roomId': _room!.id});
    }
    _typingDebounceTimer?.cancel();
    _typingDebounceTimer = Timer(const Duration(seconds: 2), stopTyping);
  }

  void stopTyping() {
    _typingDebounceTimer?.cancel();
    _typingDebounceTimer = null;
    if (_isLocallyTyping && _room != null) {
      _isLocallyTyping = false;
      _socketService.emit(AppConstants.emitTypingStop, {'roomId': _room!.id});
    } else {
      _isLocallyTyping = false;
    }
  }

  void returnToLobby(String roomId) {
    _socketService.emit(AppConstants.emitReturnToLobby, {'roomId': roomId});
  }

  Future<void> leaveRoom() async {
    if (_room == null) return;
    stopTyping();
    _socketService.emit(AppConstants.emitLeaveRoom, {'roomId': _room!.id});
    _syncedPlayingViaFullSync = false;
    _room = null;
    _myRole = null;
    _myWord = null;
    _gameResult = null;
    _eliminatedInfo = null;
    _clearTransientRoundState();
    await _clearSavedSession();
    notifyListeners();
  }

  void reshuffleWords() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitReshuffleWords, {'roomId': _room!.id});
  }

  void endGame() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitEndGame, {'roomId': _room!.id});
  }

  void sendReaction(String emoji) {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitSendReaction, {
      'roomId': _room!.id,
      'emoji': emoji,
    });
  }

  void requestSync() {
    if (_room == null) return;
    _socketService.emit(AppConstants.emitRequestSync, {'roomId': _room!.id});
  }

  Future<String> checkServerHealth() async {
    final client = io.HttpClient();
    try {
      client.connectionTimeout = const Duration(seconds: 5);
      final healthUri = Uri.parse('$_serverUrl/health');
      final request = await client.getUrl(healthUri);
      final response = await request.close();
      await response.drain<void>();

      if (response.statusCode == 200) {
        return 'Server Reachable (200 OK)';
      }

      // Fallback to root path for legacy server instances
      final rootRequest = await client.getUrl(Uri.parse(_serverUrl));
      final rootResponse = await rootRequest.close();
      await rootResponse.drain<void>();
      if (rootResponse.statusCode == 200) {
        return 'Server Reachable (200 OK)';
      }
      return 'Server Status: ${rootResponse.statusCode}';
    } catch (e) {
      return 'Network Error: $e';
    } finally {
      client.close();
    }
  }

  void _startHeartbeat() {
    _stopHeartbeat();
    _latencyTimer = Timer.periodic(const Duration(seconds: 5), (_) async {
      if (!_socketService.isConnected) return;
      final start = DateTime.now().millisecondsSinceEpoch;
      _socketService.emitWithAck(AppConstants.emitPing, null, (_) {
        final end = DateTime.now().millisecondsSinceEpoch;
        _latency = end - start;
        notifyListeners();
      });
    });
  }

  void _stopHeartbeat() {
    _latencyTimer?.cancel();
    _latencyTimer = null;
  }

  void _setTimedError(String msg, {Duration duration = const Duration(seconds: 3)}) {
    _errorClearTimer?.cancel();
    _errorMessage = msg;
    _errorClearTimer = Timer(duration, () {
      if (_errorMessage == msg) {
        _errorMessage = null;
        notifyListeners();
      }
    });
  }

  @override
  void dispose() {
    _disposed = true;
    for (final entry in _boundListeners) {
      _socketService.off(entry.key, entry.value);
    }
    _boundListeners.clear();
    _stopHeartbeat();
    _typingDebounceTimer?.cancel();
    _errorClearTimer?.cancel();
    _votingResultTimer?.cancel();
    _eliminationAudioTimer?.cancel();
    _clearTypingPlayers();
    for (final t in _reactionTimers) {
      t.cancel();
    }
    _reactionTimers.clear();
    super.dispose();
  }
}
