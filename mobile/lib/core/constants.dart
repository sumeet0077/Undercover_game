class AppConstants {
  // Networking
  static const String defaultBaseUrl = String.fromEnvironment(
    'SERVER_URL',
    defaultValue: 'https://undercover-backend-uezs.onrender.com',
  );
  static const String productionUrl = 'https://undercover-backend-uezs.onrender.com';
  static const String iosLocalhostUrl = 'http://127.0.0.1:3000';
  static const String androidEmulatorUrl = 'http://10.0.2.2:3000';
  static const String defaultWebUrl = String.fromEnvironment(
    'WEB_URL',
    defaultValue: 'https://sigmabluff.app',
  );

  // Kept for backwards compatibility with callers referencing AppConstants.baseUrl
  static const String baseUrl = defaultBaseUrl;

  // Deep Link Channel
  static const String deepLinkChannel = 'com.sigmabluff.mobile/deep_link';
  static const String deepLinkScheme = 'sigmabluff';

  // Canonical Avatars & Curated Picker
  static const List<String> canonicalAvatars = [
    '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
  ];

  static const List<String> curatedAvatars = [
    '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯',
    '🦁', '🐸', '🐵', '🦄', '🐙', '🤖', '👽', '👻', '🥷', '🧙',
  ];

  // Categories, Timers, & Role Presets
  static const List<String> wordCategories = [
    'ALL',
    'EASY',
    'MEDIUM',
    'TRICKY',
    'PLACES',
    'CONCEPTS',
    'CUSTOM',
  ];

  static const List<int> timerOptions = [0, 30, 45, 60, 90];

  static const List<String> rolePresets = [
    'CLASSIC',
    'CHAOS',
    'BLITZ',
    'LIVING_ROOM',
    'CUSTOM',
  ];

  // Socket Events (Client -> Server)
  static const String emitCreateRoom = 'create_room';
  static const String emitJoinRoom = 'join_room';
  static const String emitRejoinGame = 'rejoin_game';
  static const String emitUpdateConfig = 'update_config';
  static const String emitUpdateAvatar = 'update_avatar';
  static const String emitStartGame = 'start_game';
  static const String emitSubmitDescription = 'submit_description';
  static const String emitAdvanceVerbalTurn = 'advance_verbal_turn';
  static const String emitToggleReadyVote = 'toggle_ready_vote';
  static const String emitForceStartVote = 'force_start_vote';
  static const String emitSubmitVote = 'submit_vote';
  static const String emitSubmitGlitchGuess = 'submit_glitch_guess';
  static const String emitSkipGlitchGuess = 'skip_glitch_guess';
  static const String emitKickPlayer = 'kick_player';
  static const String emitTransferHost = 'transfer_host';
  static const String emitReshuffleWords = 'reshuffle_words';
  static const String emitReturnToLobby = 'return_to_lobby';
  static const String emitRematch = 'rematch';
  static const String emitTypingStart = 'typing_start';
  static const String emitTypingStop = 'typing_stop';
  static const String emitSendReaction = 'send_reaction';
  static const String emitRequestSync = 'request_sync';
  static const String emitPing = 'ping';
  static const String emitLeaveRoom = 'leave_room';
  static const String emitEndGame = 'end_game';

  // Socket Events (Server -> Client)
  static const String onRoomCreated = 'room_created';
  static const String onRoomUpdate = 'room_update';
  static const String onFullSync = 'full_sync';
  static const String onPlayerJoined = 'player_joined';
  static const String onError = 'error';
  static const String onRejoinFailed = 'rejoin_failed';
  static const String onYourInfo = 'your_info';
  static const String onGameStarted = 'game_started';
  static const String onUpdateDescriptions = 'update_descriptions';
  static const String onNextTurn = 'next_turn';
  static const String onPhaseChange = 'phase_change';
  static const String onUpdateVotes = 'update_votes';
  static const String onVoteConfirmed = 'vote_confirmed';
  static const String onVotingResult = 'voting_result';
  static const String onGlitchGuessPrompt = 'glitch_guess_prompt';
  static const String onGlitchGuessResult = 'glitch_guess_result';
  static const String onTimerSync = 'timer_sync';
  static const String onNewRound = 'new_round';
  static const String onGameOver = 'game_over';
  static const String onNotification = 'notification';
  static const String onPlayerTyping = 'player_typing';
  static const String onReceiveReaction = 'receive_reaction';
  static const String onPlayerDisconnected = 'player_disconnected';
  static const String onKickedFromRoom = 'kicked_from_room';
  static const String onPlayerKicked = 'player_kicked';
  static const String onRoomDestroyed = 'room_destroyed';
  static const String onLeftRoomSuccess = 'left_room_success';

  // Socket.IO Lifecycle Events
  static const String onConnect = 'connect';
  static const String onReconnect = 'reconnect';
  static const String onConnectError = 'connect_error';
  static const String onConnectTimeout = 'connect_timeout';
  static const String onDisconnect = 'disconnect';
}
