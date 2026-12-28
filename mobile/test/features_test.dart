import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:mobile/core/constants.dart';
import 'package:mobile/data/word_packs.dart';
import 'package:mobile/models/room.dart';
import 'package:mobile/providers/game_provider.dart';
import 'package:mobile/providers/pass_and_play_provider.dart';
import 'package:mobile/screens/game_screen.dart';
import 'package:mobile/screens/landing_screen.dart';
import 'package:mobile/screens/lobby_screen.dart';
import 'package:mobile/screens/pass_and_play_screen.dart';
import 'package:mobile/services/audio_service.dart';
import 'package:mobile/services/socket_service.dart';
import 'package:mobile/services/tts_service.dart';
import 'package:mobile/utils/invite_parser.dart';
import 'package:mobile/utils/qr_code.dart';
import 'package:mobile/widgets/qr_invite_dialog.dart';
import 'package:mobile/widgets/secret_word_card.dart';

class TestSocketService implements SocketService {
  final Map<String, List<Function(dynamic)>> _handlers = {};
  final List<Map<String, dynamic>> emitted = [];
  bool _connected = true;
  String? _id = 'sock-1';
  String _url = AppConstants.defaultBaseUrl;

  @override
  bool get isConnected => _connected;

  @override
  String? get socketId => _id;

  @override
  String get activeUrl => _url;

  set socketId(String? value) => _id = value;

  @override
  void initSocket({String? url}) {
    if (url != null) _url = url;
  }

  @override
  void reconnectTo(String url) {
    _url = url;
  }

  @override
  void connect() {
    _connected = true;
  }

  @override
  void disconnect() {
    _connected = false;
  }

  @override
  void emit(String event, [dynamic data]) {
    emitted.add({'event': event, 'data': data});
  }

  @override
  void emitWithAck(String event, dynamic data, Function(dynamic) ack) {
    emitted.add({'event': event, 'data': data});
  }

  @override
  void on(String event, Function(dynamic) callback) {
    _handlers.putIfAbsent(event, () => []).add(callback);
  }

  @override
  void off(String event, [Function(dynamic)? callback]) {
    if (callback == null) {
      _handlers.remove(event);
    } else {
      _handlers[event]?.remove(callback);
    }
  }

  void trigger(String event, [dynamic data]) {
    final list = _handlers[event];
    if (list == null) return;
    for (final cb in List<Function(dynamic)>.from(list)) {
      cb(data);
    }
  }
}

void main() {
  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await AudioService.instance.setMuted(false);
    await TtsService.instance.setMuted(false);
  });

  group('RoomConfig & Presets', () {
    test('normalizes timer values with explicit Off = 0 and clamps imposter bounds', () {
      final parsed = RoomConfig.fromJson({
        'ucCount': 5,
        'mrWhiteCount': 2,
        'turnTimerSeconds': 'OFF',
        'voteTimerSeconds': '30',
        'discussionTimerSeconds': 30,
        'glitchGuessTimerSeconds': 200,
        'category': 'tricky',
        'verbalMode': true,
      });

      expect(parsed.turnTimerSeconds, 0);
      expect(parsed.voteTimerSeconds, 30);
      expect(parsed.discussionTimerSeconds, 30);
      expect(parsed.discussionEnabled, isTrue);
      expect(parsed.glitchGuessTimerSeconds, 180);
      expect(parsed.category, 'TRICKY');
      expect(parsed.verbalMode, isTrue);

      final bounded = parsed.bounded(4);
      expect(bounded.ucCount, 1);
      expect(bounded.mrWhiteCount, 0);
      expect(parsed.bounded(5).ucCount + parsed.bounded(5).mrWhiteCount, 2);
      expect(parsed.bounded(7).ucCount + parsed.bounded(7).mrWhiteCount, 3);
    });

    test('applies synced presets and enforces timer-off in CLASSIC and LIVING_ROOM', () {
      const base = RoomConfig();
      final classic5 = base.applyPreset('CLASSIC', 5);
      expect(classic5.ucCount, 1);
      expect(classic5.mrWhiteCount, 1);
      expect(classic5.turnTimerSeconds, 0);
      expect(classic5.voteTimerSeconds, 0);
      expect(classic5.discussionTimerSeconds, 0);
      expect(classic5.glitchGuessTimerSeconds, 0);
      expect(classic5.discussionEnabled, isFalse);
      expect(classic5.verbalMode, isFalse);
      expect(classic5.firstSpeakerNeverGlitch, isTrue);
      expect(classic5.glitchLastGuess, isTrue);

      final classic7 = base.applyPreset('CLASSIC', 7);
      expect(classic7.ucCount, 2);
      expect(classic7.mrWhiteCount, 1);

      final chaos4 = base.applyPreset('CHAOS', 4);
      expect(chaos4.ucCount, 1);
      expect(chaos4.mrWhiteCount, 0);

      final chaos7 = base.applyPreset('CHAOS', 7);
      expect(chaos7.ucCount, 2);
      expect(chaos7.mrWhiteCount, 1);
      expect(chaos7.turnTimerSeconds, 45);
      expect(chaos7.voteTimerSeconds, 45);
      expect(chaos7.discussionTimerSeconds, 30);
      expect(chaos7.glitchGuessTimerSeconds, 30);
      expect(chaos7.discussionEnabled, isTrue);
      expect(chaos7.firstSpeakerNeverGlitch, isFalse);

      final livingRoom5 = base.applyPreset('LIVING_ROOM', 5);
      expect(livingRoom5.ucCount, 1);
      expect(livingRoom5.mrWhiteCount, 1);
      expect(livingRoom5.verbalMode, isTrue);
      expect(livingRoom5.discussionEnabled, isFalse);
      expect(livingRoom5.turnTimerSeconds, 0);
      expect(livingRoom5.voteTimerSeconds, 0);
      expect(livingRoom5.discussionTimerSeconds, 0);
      expect(livingRoom5.glitchGuessTimerSeconds, 0);

      final blitz5 = base.applyPreset('BLITZ', 5);
      expect(blitz5.ucCount, 1);
      expect(blitz5.mrWhiteCount, 1);
      expect(blitz5.turnTimerSeconds, 30);
      expect(blitz5.voteTimerSeconds, 30);
      expect(blitz5.discussionTimerSeconds, 0);
      expect(blitz5.glitchGuessTimerSeconds, 30);
      expect(blitz5.discussionEnabled, isFalse);
    });
  });

  group('Invite Parser & QR Code', () {
    test('parses room codes, web invite URLs, and deep links', () {
      expect(parseRoomInvite('ab12cd'), 'AB12CD');
      expect(parseRoomInvite('sigmabluff://join?room=xyz999'), 'XYZ999');
      expect(parseRoomInvite('https://sigmabluff.app/?room=test42'), 'TEST42');
      expect(parseRoomInvite('invalid!'), isNull);
      expect(buildDeepLink('abc123'), 'sigmabluff://join?room=ABC123');
    });

    test('generates valid QR matrix with finder patterns, timing pattern, and matching format info copies', () {
      final matrix = QrCodeMatrix.encode('sigmabluff://join?room=ABCD12');
      final size = matrix.size;
      expect(size, greaterThanOrEqualTo(21));

      // Top-left, top-right, bottom-left finder corners and centers must be dark
      expect(matrix.modules[0][0], isTrue);
      expect(matrix.modules[0][6], isTrue);
      expect(matrix.modules[6][0], isTrue);
      expect(matrix.modules[3][3], isTrue);
      expect(matrix.modules[0][size - 1], isTrue);
      expect(matrix.modules[3][size - 4], isTrue);
      expect(matrix.modules[size - 1][0], isTrue);
      expect(matrix.modules[size - 4][3], isTrue);

      // Separator around top-left finder must be light
      expect(matrix.modules[7][0], isFalse);
      expect(matrix.modules[0][7], isFalse);

      // Timing pattern at (8, 6) and (6, 8) must remain dark (not clobbered by format info)
      expect(matrix.modules[8][6], isTrue);
      expect(matrix.modules[6][8], isTrue);

      // Dark module at (size - 8, 8)
      expect(matrix.modules[size - 8][8], isTrue);

      // Copy 1 format info around top-left finder must match Copy 2 around top-right / bottom-left
      for (int i = 0; i < 15; i++) {
        final bool copy1;
        if (i < 6) {
          copy1 = matrix.modules[i][8];
        } else if (i == 6) {
          copy1 = matrix.modules[7][8];
        } else if (i == 7) {
          copy1 = matrix.modules[8][8];
        } else if (i == 8) {
          copy1 = matrix.modules[8][7];
        } else {
          copy1 = matrix.modules[8][14 - i];
        }

        final bool copy2 = i < 8
            ? matrix.modules[8][size - 1 - i]
            : matrix.modules[size - 15 + i][8];

        expect(copy1, equals(copy2), reason: 'Format info bit $i mismatch between Copy 1 and Copy 2');
      }

      // Version 6 (134 byte max) encoding succeeds
      final v6Matrix = QrCodeMatrix.encode('A' * 134);
      expect(v6Matrix.size, 41);
    });
  });

  group('WordPacks & PassAndPlayProvider', () {
    test('parses bulk custom words and supports non-repeating deck with timer Off', () {
      final custom = WordPacks.parseBulkCustomWords('Pizza, Pasta\nSun, Moon\nSame, Same\n');
      expect(custom.length, 2);

      final pnp = PassAndPlayProvider();
      addTearDown(pnp.dispose);

      pnp.updateConfig(
        const RoomConfig(
          ucCount: 1,
          mrWhiteCount: 0,
          category: 'CUSTOM',
          customWords: [
            ['Pizza', 'Pasta'],
            ['Dog', 'Wolf'],
          ],
          turnTimerSeconds: 0,
          voteTimerSeconds: 0,
          discussionTimerSeconds: 0,
          glitchGuessTimerSeconds: 0,
          discussionEnabled: false,
        ),
      );

      expect(pnp.startMatch(), isTrue);
      expect(pnp.phase, PassAndPlayPhase.cardHandoff);
      expect(pnp.remainingSeconds, isNull); // Timer Off -> no timer
      expect(pnp.deckRemaining, 1);

      // Reveal and hide all 3 cards
      for (int i = 0; i < 3; i++) {
        pnp.revealCurrentCard();
        expect(pnp.phase, PassAndPlayPhase.cardReveal);
        pnp.hideAndNextCard();
      }

      expect(pnp.phase, PassAndPlayPhase.clueRound);
      expect(pnp.remainingSeconds, isNull);

      // Submit 3 clues
      pnp.submitClue('First clue');
      pnp.submitClue('Second clue');
      pnp.submitClue('Third clue');

      expect(pnp.phase, PassAndPlayPhase.voteHandoff);

      // Cast votes (first 2 vote for player 3, player 3 skips)
      final targetId = pnp.players[2].id;
      for (int i = 0; i < 3; i++) {
        pnp.openVoterBallot();
        final voter = pnp.currentVoter!;
        pnp.castVote(voter.id == targetId ? 'SKIP' : targetId);
      }

      expect(pnp.phase, PassAndPlayPhase.voteResult);
      expect(pnp.lastVoteResult!['ballots'], isNotEmpty);

      pnp.proceedFromVoteResult();
      // Either gameOver (if Sigma eliminated) or next round clueRound
      expect(
        pnp.phase == PassAndPlayPhase.gameOver || pnp.phase == PassAndPlayPhase.clueRound,
        isTrue,
      );
    });

    test('triggers Glitch last guess on vote-out and awards canonical +3 on correct guess', () {
      final pnp = PassAndPlayProvider();
      addTearDown(pnp.dispose);

      pnp.updateConfig(
        const RoomConfig(
          ucCount: 0,
          mrWhiteCount: 1,
          glitchLastGuess: true,
          glitchGuessTimerSeconds: 0,
          category: 'CUSTOM',
          customWords: [
            ['Coffee', 'Tea'],
          ],
        ),
      );
      expect(pnp.startMatch(), isTrue);

      for (int i = 0; i < 3; i++) {
        pnp.revealCurrentCard();
        pnp.hideAndNextCard();
      }
      for (int i = 0; i < 3; i++) {
        pnp.submitClue('clue $i');
      }

      final glitchPlayer = pnp.players.firstWhere((p) => p.role == 'GLITCH');
      final packPlayer = pnp.players.firstWhere((p) => p.role == 'PACK');
      final packWord = packPlayer.word;

      for (int i = 0; i < 3; i++) {
        pnp.openVoterBallot();
        final voter = pnp.currentVoter!;
        pnp.castVote(voter.id == glitchPlayer.id ? 'SKIP' : glitchPlayer.id);
      }

      expect(pnp.phase, PassAndPlayPhase.voteResult);
      pnp.proceedFromVoteResult();

      expect(pnp.phase, PassAndPlayPhase.glitchGuess);
      expect(pnp.remainingSeconds, isNull); // Glitch guess timer Off

      pnp.submitGlitchGuess('  ${packWord.toLowerCase()}  ');
      expect(pnp.phase, PassAndPlayPhase.gameOver);
      expect(pnp.winners, 'GLITCH');

      final glitchScore =
          pnp.scoreboard.firstWhere((e) => e['name'] == glitchPlayer.name);
      expect(glitchScore['points'], 3);
      expect(glitchScore['wins'], 1);
    });
  });

  group('AudioService & TtsService Mute Flags', () {
    test('persists sfxMuted and ttsMuted flags cleanly', () async {
      await AudioService.instance.setMuted(true);
      expect(AudioService.instance.isMuted, isTrue);
      await AudioService.instance.toggleMute();
      expect(AudioService.instance.isMuted, isFalse);

      await TtsService.instance.setMuted(true);
      expect(TtsService.instance.isMuted, isTrue);
      await TtsService.instance.toggleMute();
      expect(TtsService.instance.isMuted, isFalse);
    });
  });

  group('Widgets & Wave 2 UI Flows', () {
    testWidgets('SecretWordCard supports tap-to-peek and 4s auto-collapse',
        (WidgetTester tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: SecretWordCard(
              word: 'You are The gLiTcH',
              role: 'GLITCH',
              showRole: false,
            ),
          ),
        ),
      );

      expect(find.text('TAP / HOLD TO REVEAL'), findsOneWidget);
      expect(find.text('You are The gLiTcH'), findsNothing);

      await tester.tap(find.byType(SecretWordCard));
      await tester.pump();

      expect(find.text('You are The gLiTcH'), findsOneWidget);
      expect(find.text('The gLiTcH'), findsOneWidget);

      // Advance past 4 seconds so auto-collapse fires
      for (int i = 0; i < 45; i++) {
        await tester.pump(const Duration(milliseconds: 100));
      }
      expect(find.text('TAP / HOLD TO REVEAL'), findsOneWidget);
      expect(find.text('You are The gLiTcH'), findsNothing);
    });

    testWidgets('QrInviteDialog renders QR widget and deep link',
        (WidgetTester tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: QrInviteDialog(roomId: 'PARTY1'),
          ),
        ),
      );

      expect(find.byType(QrCodeWidget), findsOneWidget);
      expect(find.text('PARTY1'), findsOneWidget);
      expect(find.text('sigmabluff://join?room=PARTY1'), findsOneWidget);
    });

    testWidgets('LandingScreen Server Settings updates endpoint and reconnects SocketService',
        (WidgetTester tester) async {
      final socket = TestSocketService();
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: LandingScreen()),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byTooltip('Server Settings'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Localhost iOS'));
      await tester.pump();
      await tester.tap(find.text('Save & Reconnect'));
      await tester.pumpAndSettle();

      expect(provider.serverUrl, AppConstants.iosLocalhostUrl);
      expect(socket.activeUrl, AppConstants.iosLocalhostUrl);
    });

    testWidgets('GameScreen handles DISCUSSION, VOTING (hidden tally), GLITCH_GUESS, and kicked_from_room',
        (WidgetTester tester) async {
      final socket = TestSocketService();
      socket.socketId = 'p1';
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);
      await provider.setPlayerName('Alice');

      socket.trigger(AppConstants.onFullSync, {
        'timestamp': DateTime.now().millisecondsSinceEpoch,
        'room': {
          'id': 'ROOM99',
          'status': 'PLAYING',
          'phase': 'DISCUSSION',
          'round': 1,
          'readyToVote': [],
          'config': {'ucCount': 1, 'mrWhiteCount': 1, 'discussionEnabled': true, 'showRole': false},
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': true, 'avatar': 2},
          ],
        },
      });
      socket.trigger(AppConstants.onYourInfo, {'role': 'PACK', 'word': 'Coffee'});

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: GameScreen()),
        ),
      );
      await tester.pump(const Duration(milliseconds: 500));

      // Discussion phase lock + host override
      expect(find.textContaining('Voting Locked (0/3 Ready)'), findsOneWidget);
      expect(find.text('Ready to Vote'), findsOneWidget);
      expect(find.text('Start Vote Now'), findsOneWidget);

      await tester.tap(find.text('Ready to Vote'));
      expect(socket.emitted.any((e) => e['event'] == AppConstants.emitToggleReadyVote), isTrue);

      // Move to VOTING with redacted votes -> no per-candidate Badge
      socket.trigger(AppConstants.onFullSync, {
        'room': {
          'id': 'ROOM99',
          'status': 'PLAYING',
          'phase': 'VOTING',
          'round': 1,
          'votes': {'p2': 'VOTED'},
          'config': {'ucCount': 1, 'mrWhiteCount': 1, 'showRole': false},
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': true, 'avatar': 2},
          ],
        },
      });
      await tester.pump(const Duration(milliseconds: 500));

      expect(find.byType(Badge), findsNothing);
      expect(find.text('1/3 Voted'), findsOneWidget);
      expect(find.text('✓ VOTED'), findsOneWidget);

      // Voting result overlay dismissed immediately by glitch_guess_prompt
      socket.trigger(AppConstants.onVotingResult, {
        'result': 'Eliminated',
        'eliminated': {'id': 'p3', 'name': 'Eve', 'role': 'GLITCH'},
        'ballots': [
          {'voterName': 'Alice', 'targetName': 'Eve'},
        ],
      });
      await tester.pump(const Duration(milliseconds: 200));
      expect(find.text('BALLOT REVEAL'), findsOneWidget);
      expect(find.text('Alice ➔ Eve'), findsOneWidget);

      socket.trigger(AppConstants.onGlitchGuessPrompt, {
        'playerId': 'p3',
        'playerName': 'Eve',
      });
      await tester.pump(const Duration(milliseconds: 200));
      expect(find.text('BALLOT REVEAL'), findsNothing);
      expect(find.text('Skip Guess'), findsOneWidget);

      // Kicked from room navigates back to LandingScreen
      socket.trigger(AppConstants.onKickedFromRoom, {'message': 'You were removed from this room'});
      await tester.pumpAndSettle();
      expect(find.byType(LandingScreen), findsOneWidget);
      await tester.pump(const Duration(seconds: 4));
    });

    testWidgets('LobbyScreen shows preset chips and explicit Off timer chips for host',
        (WidgetTester tester) async {
      final socket = TestSocketService();
      socket.socketId = 'p1';
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);

      socket.trigger(AppConstants.onFullSync, {
        'room': {
          'id': 'LOBBY1',
          'status': 'LOBBY',
          'phase': '',
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': true, 'avatar': 2},
          ],
        },
      });

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: LobbyScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('CLASSIC'), findsOneWidget);
      expect(find.text('LIVING ROOM'), findsOneWidget);
      expect(find.text('Off'), findsWidgets);
      expect(find.text('QR Invite'), findsOneWidget);
    });

    testWidgets('PassAndPlayScreen shows Discussion & gLiTcH timers and clears discussionTimerSeconds on toggle OFF after CHAOS',
        (WidgetTester tester) async {
      final pnp = PassAndPlayProvider();
      addTearDown(pnp.dispose);

      await tester.pumpWidget(
        ChangeNotifierProvider<PassAndPlayProvider>.value(
          value: pnp,
          child: const MaterialApp(home: PassAndPlayScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Sigma'), findsOneWidget);
      expect(find.text('The gLiTcH'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.text('Discussion Timer'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('Discussion Timer'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.text('gLiTcH Guess Timer'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.text('gLiTcH Guess Timer'), findsOneWidget);
      expect(find.text('Off'), findsWidgets);

      // Apply CHAOS preset -> discussionEnabled = true, discussionTimerSeconds = 30
      await tester.scrollUntilVisible(
        find.text('CHAOS'),
        -300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(find.text('CHAOS'));
      await tester.pumpAndSettle();

      expect(pnp.config.discussionEnabled, isTrue);
      expect(pnp.config.discussionTimerSeconds, 30);

      // Toggle Pre-Vote Discussion OFF -> must reset both discussionEnabled and discussionTimerSeconds
      await tester.scrollUntilVisible(
        find.text('Pre-Vote Discussion'),
        300,
        scrollable: find.byType(Scrollable).first,
      );
      await tester.tap(find.text('Pre-Vote Discussion'));
      await tester.pumpAndSettle();

      expect(pnp.config.discussionEnabled, isFalse);
      expect(pnp.config.discussionTimerSeconds, 0);
    });

    test('GameProvider handles kicked_from_room reason, player_kicked playerName, empty Glitch guess, and setServerUrl clearing lastRoomId',
        () async {
      SharedPreferences.setMockInitialValues({'lastRoomId': 'OLD123'});
      final socket = TestSocketService();
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);

      socket.trigger(AppConstants.onPlayerKicked, {'playerId': 'p2', 'playerName': 'Bob'});
      expect(provider.errorMessage, 'Bob was removed from the room');

      socket.trigger(AppConstants.onGlitchGuessResult, {
        'correct': false,
        'guess': '',
        'playerName': 'Eve',
      });
      expect(provider.errorMessage, 'Eve missed the Pack word.');

      socket.trigger(AppConstants.onKickedFromRoom, {
        'roomId': 'ROOM1',
        'reason': 'You were removed from the room by the host.',
      });
      expect(provider.wasKicked, isTrue);
      expect(provider.errorMessage, 'You were removed from the room by the host.');

      provider.clearError();
      expect(provider.errorMessage, isNull);

      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('lastRoomId', 'ROOM1');
      await provider.setServerUrl(AppConstants.iosLocalhostUrl);
      expect(prefs.getString('lastRoomId'), isNull);
      expect(socket.activeUrl, AppConstants.iosLocalhostUrl);
    });
  });

  group('Milestone 3 Parity, Auth, Sync & UI Fixes', () {
    test('RoomConfig clears discussionTimerSeconds when discussionEnabled == false and deduplicates/bounds customWords', () {
      final cfg = RoomConfig.fromJson({
        'discussionEnabled': false,
        'discussionTimerSeconds': 45,
        'customWords': [
          ['Alpha', 'Beta'],
          ['alpha', 'beta'],
          ['TooLong' * 10, 'Short'],
          ['Same', 'same'],
          ['Gamma', 'Delta'],
        ],
      });
      expect(cfg.discussionEnabled, isFalse);
      expect(cfg.discussionTimerSeconds, 0);
      expect(cfg.customWords, [
        ['Alpha', 'Beta'],
        [('TooLong' * 10).substring(0, 60), 'Short'],
        ['Gamma', 'Delta'],
      ]);

      final updated = cfg.copyWith(discussionTimerSeconds: 30, discussionEnabled: true);
      expect(updated.discussionEnabled, isTrue);
      expect(updated.discussionTimerSeconds, 30);

      final turnedOff = updated.copyWith(discussionEnabled: false);
      expect(turnedOff.discussionEnabled, isFalse);
      expect(turnedOff.discussionTimerSeconds, 0);
    });

    test('WordPacks has zero duplicate words across 121 pairs and parses extended bulk separators', () {
      final all = WordPacks.allPairs;
      expect(all.length, 121);
      final seen = <String>{};
      for (final pair in all) {
        expect(pair.length, 2);
        expect(seen.add(pair[0].toLowerCase()), isTrue, reason: 'Duplicate word: ${pair[0]}');
        expect(seen.add(pair[1].toLowerCase()), isTrue, reason: 'Duplicate word: ${pair[1]}');
      }

      final parsed = WordPacks.parseBulkCustomWords(
        'One; Two\n'
        'Three\tFour\n'
        'Five -> Six\n'
        'Seven - Eight\n'
        'A / B | C\n'
        'D, E - F\n'
        'one; two\n'
        '${"X" * 65}, Valid\n',
      );
      expect(parsed, [
        ['One', 'Two'],
        ['Three', 'Four'],
        ['Five', 'Six'],
        ['Seven', 'Eight'],
        ['A', 'B'],
        ['D', 'E'],
        ['X' * 60, 'Valid'],
      ]);
    });

    test('InviteParser & QrCodePainter support ?code=, &server=, 4-12 bounds, quietZone=4, and >134 byte fallback', () async {
      expect(parseRoomInvite('ABC'), isNull);
      expect(parseRoomInvite('https://sigmabluff.app/?code=join99'), 'JOIN99');
      final details = parseRoomInviteDetails(
        'sigmabluff://join?room=room42&server=http%3A%2F%2F192.168.1.50%3A3000',
      );
      expect(details.roomId, 'ROOM42');
      expect(details.serverUrl, 'http://192.168.1.50:3000');

      expect(
        buildDeepLink('room42', serverUrl: 'http://192.168.1.50:3000/'),
        'sigmabluff://join?room=ROOM42&server=http%3A%2F%2F192.168.1.50%3A3000',
      );
      expect(
        buildWebInviteLink('room42', serverUrl: 'http://192.168.1.50:3000'),
        'https://sigmabluff.app/?room=ROOM42&server=http%3A%2F%2F192.168.1.50%3A3000',
      );
      expect(QrCodePainter.quietZone, 4);
    });

    testWidgets('QrCodeWidget shows fallback message when payload exceeds 134 bytes and QrInviteDialog shows Copy Web Link',
        (WidgetTester tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Column(
              children: [
                QrCodeWidget(data: 'A' * 140, size: 160),
                const Expanded(
                  child: QrInviteDialog(
                    roomId: 'ROOM42',
                    serverUrl: 'http://192.168.1.50:3000',
                  ),
                ),
              ],
            ),
          ),
        ),
      );
      expect(find.textContaining('Invite URL too long for QR code'), findsOneWidget);
      expect(find.text('Copy Web Link'), findsOneWidget);
      expect(find.textContaining('&server='), findsOneWidget);
    });

    test('GameProvider handles sessionToken auth, single rejoin on connect, dispose detachment, and round/vote sync',
        () async {
      SharedPreferences.setMockInitialValues({});
      final socket = TestSocketService();
      socket.socketId = 'p1';
      final provider = GameProvider(socketService: socket);
      await Future<void>.delayed(Duration.zero);

      await provider.setPlayerName('  ${"A" * 30}  ');
      expect(provider.playerName.length, 24);

      // joinRoom does not prematurely persist lastRoomId
      provider.joinRoom('ROOM1');
      var prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('lastRoomId'), isNull);

      // onError when _room == null clears session
      await prefs.setString('lastRoomId', 'STALE');
      await prefs.setString('sessionToken', 'stale-tok');
      socket.trigger(AppConstants.onError, 'Room not found');
      await Future<void>.delayed(Duration.zero);
      expect(prefs.getString('lastRoomId'), isNull);
      expect(prefs.getString('sessionToken'), isNull);

      // room_created stores sessionToken & lastRoomId
      socket.trigger(AppConstants.onRoomCreated, {
        'roomId': 'ROOM1',
        'sessionToken': 'tok-secret-256',
        'room': {
          'id': 'ROOM1',
          'status': 'LOBBY',
          'phase': '',
          'players': [
            {'id': 'p1', 'name': 'A' * 24, 'isHost': true, 'isAlive': true, 'avatar': 0},
          ],
        },
      });
      await Future<void>.delayed(Duration.zero);
      expect(provider.sessionToken, 'tok-secret-256');
      expect(prefs.getString('lastRoomId'), 'ROOM1');
      expect(prefs.getString('sessionToken'), 'tok-secret-256');

      // onConnect emits rejoin_game once; onReconnect does not duplicate
      socket.emitted.clear();
      socket.trigger(AppConstants.onConnect);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      socket.trigger(AppConstants.onReconnect);
      await Future<void>.delayed(const Duration(milliseconds: 10));
      final rejoins = socket.emitted.where((e) => e['event'] == AppConstants.emitRejoinGame).toList();
      expect(rejoins.length, 1);
      expect(rejoins.first['data']['sessionToken'], 'tok-secret-256');

      // Multi-player typing
      socket.trigger(AppConstants.onPlayerTyping, {'playerId': 'p2', 'playerName': 'Bob', 'isTyping': true});
      socket.trigger(AppConstants.onPlayerTyping, {'playerId': 'p3', 'playerName': 'Eve', 'isTyping': true});
      expect(provider.typingPlayers.length, 2);

      // onGameStarted increments gameStartSeq, clears gameResult & stale fields, clamps currentTurnIndex
      socket.trigger(AppConstants.onGameOver, {'winners': 'PACK', 'allRoles': []});
      expect(provider.gameResult, isNotNull);
      provider.rematch(); // Should NOT optimistically clear _gameResult before ack
      expect(provider.gameResult, isNotNull);

      final prevSeq = provider.gameStartSeq;
      socket.trigger(AppConstants.onGameStarted, {
        'status': 'PLAYING',
        'phase': 'DESCRIPTION',
        'currentTurn': 'missing-id',
      });
      expect(provider.gameStartSeq, prevSeq + 1);
      expect(provider.gameResult, isNull);
      expect(provider.room!.currentTurnIndex, 0);

      // _myConfirmedVoteTarget cleared on deleted vote
      socket.trigger(AppConstants.onRoomUpdate, {
        'id': 'ROOM1',
        'status': 'PLAYING',
        'phase': 'VOTING',
        'votes': {'p1': 'VOTED'},
        'players': [
          {'id': 'p1', 'name': 'A' * 24, 'isHost': true, 'isAlive': true, 'avatar': 0},
          {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
        ],
      });
      socket.trigger(AppConstants.onVoteConfirmed, {'targetId': 'p2'});
      expect(provider.myConfirmedVoteTarget, 'p2');
      socket.trigger(AppConstants.onUpdateVotes, {'votes': {}});
      expect(provider.myConfirmedVoteTarget, isNull);

      // dispose detaches only its own listeners
      final provider2 = GameProvider(socketService: socket);
      addTearDown(provider2.dispose);
      provider.dispose();
      socket.trigger(AppConstants.onNotification, {'message': 'Still alive'});
      expect(provider2.errorMessage, 'Still alive');
    });

    test('GameProvider preserves Round 2 and GLITCH_GUESS full_sync state across mid-game rejoin game_started',
        () async {
      SharedPreferences.setMockInitialValues({});
      final socket = TestSocketService();
      socket.socketId = 'p1';
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);
      await provider.setPlayerName('Alice');

      // Simulate mid-game rejoin during Round 2 DISCUSSION: your_info -> full_sync -> game_started
      socket.trigger(AppConstants.onYourInfo, {'role': 'PACK', 'word': 'Coffee'});
      socket.trigger(AppConstants.onFullSync, {
        'timestamp': DateTime.now().millisecondsSinceEpoch,
        'room': {
          'id': 'ROOM2',
          'status': 'PLAYING',
          'phase': 'DISCUSSION',
          'round': 2,
          'turnOrder': ['p2', 'p1'],
          'readyToVote': ['p2'],
          'previousRounds': [
            [
              {'playerId': 'p1', 'name': 'Alice', 'text': 'Hot'},
              {'playerId': 'p2', 'name': 'Bob', 'text': 'Morning'},
            ],
          ],
          'descriptions': [
            {'playerId': 'p2', 'name': 'Bob', 'text': 'Caffeine'},
          ],
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': false, 'isEliminated': true, 'avatar': 2},
          ],
        },
      });
      socket.trigger(AppConstants.onGameStarted, {
        'status': 'PLAYING',
        'phase': 'DISCUSSION',
        'currentTurn': 'p2',
        'phaseDeadline': null,
        'timerDuration': 0,
      });

      expect(provider.room!.round, 2);
      expect(provider.room!.previousRounds.length, 1);
      expect(provider.room!.descriptions.length, 1);
      expect(provider.room!.turnOrder, ['p2', 'p1']);
      expect(provider.room!.readyToVote, ['p2']);

      // Simulate mid-game rejoin during GLITCH_GUESS: full_sync -> game_started preserves glitchGuessState & prompt
      socket.trigger(AppConstants.onFullSync, {
        'timestamp': DateTime.now().millisecondsSinceEpoch,
        'room': {
          'id': 'ROOM2',
          'status': 'PLAYING',
          'phase': 'GLITCH_GUESS',
          'round': 2,
          'turnOrder': ['p2', 'p1'],
          'readyToVote': ['p1', 'p2'],
          'previousRounds': [
            [
              {'playerId': 'p1', 'name': 'Alice', 'text': 'Hot'},
            ],
          ],
          'glitchGuessState': {
            'playerId': 'p3',
            'playerName': 'Eve',
            'paused': false,
            'graceDeadline': null,
          },
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': false, 'isEliminated': true, 'avatar': 2},
          ],
        },
      });
      socket.trigger(AppConstants.onGameStarted, {
        'status': 'PLAYING',
        'phase': 'GLITCH_GUESS',
        'currentTurn': null,
        'phaseDeadline': null,
        'timerDuration': 0,
      });

      expect(provider.room!.round, 2);
      expect(provider.room!.phase, 'GLITCH_GUESS');
      expect(provider.room!.glitchGuessState?['playerName'], 'Eve');
      expect(provider.glitchGuessPrompt?['playerName'], 'Eve');
      expect(provider.room!.previousRounds.length, 1);

      // Subsequent fresh game_started without preceding full_sync resets to Round 1
      socket.trigger(AppConstants.onGameStarted, {
        'status': 'PLAYING',
        'phase': 'DESCRIPTION',
        'currentTurn': 'p1',
      });
      expect(provider.room!.round, 1);
      expect(provider.room!.previousRounds, isEmpty);
      expect(provider.room!.readyToVote, isEmpty);
      expect(provider.room!.turnOrder, ['p1']);
      expect(provider.room!.glitchGuessState, isNull);
      expect(provider.glitchGuessPrompt, isNull);
    });

    test('PassAndPlayProvider clears scoreboard on new session, preserves no packWord on miss, and persists customWords',
        () async {
      final pnp = PassAndPlayProvider();
      addTearDown(pnp.dispose);

      pnp.updateConfig(
        const RoomConfig(
          ucCount: 0,
          mrWhiteCount: 1,
          glitchLastGuess: true,
          turnTimerSeconds: 15,
          category: 'CUSTOM',
          customWords: [
            ['Coffee', 'Tea'],
            ['Sun', 'Moon'],
          ],
        ),
      );
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('pnpCustomWords'), isNotEmpty);

      expect(pnp.startMatch(), isTrue);
      for (int i = 0; i < 3; i++) {
        pnp.revealCurrentCard();
        pnp.hideAndNextCard();
      }
      // Timed out clue must NOT be marked isVerbal
      pnp.submitClue('(Timed out)', isTimeout: true);
      expect(pnp.descriptions.last['isVerbal'], isFalse);
      pnp.submitClue('c2');
      pnp.submitClue('c3');

      final glitch = pnp.players.firstWhere((p) => p.role == 'GLITCH');
      for (int i = 0; i < 3; i++) {
        pnp.openVoterBallot();
        final v = pnp.currentVoter!;
        pnp.castVote(v.id == glitch.id ? 'SKIP' : glitch.id);
      }
      pnp.proceedFromVoteResult();
      expect(pnp.phase, PassAndPlayPhase.glitchGuess);

      // Missed guess must not expose packWord
      pnp.submitGlitchGuess('wrong-guess');
      expect(pnp.phase, PassAndPlayPhase.gameOver);
      expect(pnp.winners, 'PACK');
      expect(pnp.glitchGuessResult?['correct'], isFalse);
      expect(pnp.glitchGuessResult?.containsKey('packWord'), isFalse);
      expect(pnp.scoreboard, isNotEmpty);

      // Starting fresh session from Setup clears scoreboard
      pnp.returnToSetup();
      expect(pnp.startMatch(), isTrue);
      expect(pnp.scoreboard, isEmpty);
    });

    testWidgets('GameScreen hides Re-roll in GLITCH_GUESS, renders paused grace UI, and distinguishes DISCONNECTED',
        (WidgetTester tester) async {
      final socket = TestSocketService();
      socket.socketId = 'p1';
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);
      await provider.setPlayerName('Alice');

      socket.trigger(AppConstants.onFullSync, {
        'timestamp': DateTime.now().millisecondsSinceEpoch,
        'room': {
          'id': 'ROOM99',
          'status': 'PLAYING',
          'phase': 'GLITCH_GUESS',
          'round': 1,
          'phaseDeadline': DateTime.now().millisecondsSinceEpoch + 30000,
          'timerDuration': 30,
          'glitchGuessState': {
            'playerId': 'p3',
            'playerName': 'Eve',
            'paused': true,
            'graceDeadline': DateTime.now().millisecondsSinceEpoch + 30000,
          },
          'config': {'ucCount': 1, 'mrWhiteCount': 1, 'glitchGuessTimerSeconds': 30},
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'isConnected': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': false, 'isConnected': false, 'isEliminated': false, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': false, 'isConnected': false, 'isEliminated': true, 'avatar': 2},
          ],
        },
      });

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: GameScreen()),
        ),
      );
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('Re-roll Words'), findsNothing);
      expect(find.textContaining('Grace window:'), findsOneWidget);
      expect(find.text('End Guess Now (Skip Wait)'), findsOneWidget);

      await tester.tap(find.text('End Guess Now (Skip Wait)'));
      expect(socket.emitted.any((e) => e['event'] == AppConstants.emitSkipGlitchGuess), isTrue);

      // Verify Players sheet distinguishes Disconnected vs Eliminated
      await tester.tap(find.byIcon(Icons.group));
      await tester.pumpAndSettle();
      expect(find.text('Disconnected'), findsOneWidget);
      expect(find.text('Eliminated'), findsOneWidget);
    });

    testWidgets('LobbyScreen shows Offline when disconnected, QUEUED badge, and disables START MISSION outside LOBBY',
        (WidgetTester tester) async {
      final socket = TestSocketService();
      socket.disconnect();
      socket.socketId = 'p1';
      final provider = GameProvider(socketService: socket);
      addTearDown(provider.dispose);
      await provider.saveCustomWords([
        ['LocalA', 'LocalB'],
      ]);

      socket.trigger(AppConstants.onFullSync, {
        'room': {
          'id': 'LOBBY2',
          'status': 'GAMEOVER',
          'phase': 'GAMEOVER',
          'config': {'category': 'CUSTOM', 'customWordCount': 0},
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': true, 'inLobby': true, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'inLobby': true, 'isSpectator': true, 'isConnected': false, 'avatar': 1},
            {'id': 'p3', 'name': 'Eve', 'isHost': false, 'isAlive': true, 'inLobby': false, 'avatar': 2},
          ],
        },
      });

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: LobbyScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Offline'), findsOneWidget);
      expect(find.text('QUEUED'), findsOneWidget);
      expect(find.text('DISCONNECTED'), findsOneWidget);
      // Isolated custom word count (0 room pairs, not local 1 pair)
      expect(find.text('Custom Word Pack (0 pairs)'), findsOneWidget);

      final startBtn = tester.widget<ElevatedButton>(
        find.widgetWithText(ElevatedButton, 'START MISSION'),
      );
      expect(startBtn.onPressed, isNull);
    });
  });
}
