import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:mobile/core/constants.dart';
import 'package:mobile/main.dart';
import 'package:mobile/models/player.dart';
import 'package:mobile/models/room.dart';
import 'package:mobile/providers/game_provider.dart';
import 'package:mobile/screens/game_screen.dart';
import 'package:mobile/screens/landing_screen.dart';
import 'package:mobile/screens/lobby_screen.dart';
import 'package:mobile/services/socket_service.dart';

class FakeSocketService implements SocketService {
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
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('Player.fromJson', () {
    test('maps canonical avatar indices and preserves stylized Glitch word', () {
      final packPlayer = Player.fromJson({
        'id': 'p1',
        'name': 'Alice',
        'isHost': true,
        'isAlive': true,
        'avatar': 0,
        'role': 'PACK',
        'word': 'Apple',
      });
      final glitchPlayer = Player.fromJson({
        'id': 'p2',
        'name': 'Bob',
        'isHost': false,
        'isAlive': true,
        'avatar': 5,
        'role': 'GLITCH',
        'word': 'You are The gLiTcH',
        'inLobby': true,
      });
      final customAvatarPlayer = Player.fromJson({
        'id': 'p3',
        'name': 'Charlie',
        'avatar': '🤖',
        'isSpectator': true,
        'isAlive': false,
      });
      final wrappedAvatarPlayer = Player.fromJson({
        'id': 'p4',
        'name': 'Dana',
        'avatar': 12,
      });
      final negativeAvatarPlayer = Player.fromJson({
        'id': 'p5',
        'name': 'Eli',
        'avatar': -1,
      });

      expect(packPlayer.avatar, '🐶');
      expect(packPlayer.isHost, isTrue);
      expect(packPlayer.role, 'PACK');
      expect(packPlayer.word, 'Apple');

      expect(glitchPlayer.avatar, '🦊');
      expect(glitchPlayer.role, 'GLITCH');
      expect(glitchPlayer.word, 'You are The gLiTcH');
      expect(glitchPlayer.inLobby, isTrue);

      expect(customAvatarPlayer.avatar, '🤖');
      expect(customAvatarPlayer.isSpectator, isTrue);
      expect(customAvatarPlayer.isAlive, isFalse);

      expect(wrappedAvatarPlayer.avatar, '🐭');
      expect(negativeAvatarPlayer.avatar, '🐯');
    });
  });

  group('Room.fromJson', () {
    test('parses config, GAMEOVER winners, wordPair, and safe findMe lookup', () {
      final room = Room.fromJson({
        'id': 'ABC123',
        'status': 'GAMEOVER',
        'phase': 'GAMEOVER',
        'currentTurnIndex': 0,
        'round': 2,
        'winners': 'PACK',
        'wordPair': ['Coffee', 'Tea'],
        'config': {
          'ucCount': 2,
          'mrWhiteCount': 1,
          'showRole': true,
        },
        'players': [
          {
            'id': 's1',
            'name': 'Alice',
            'isHost': true,
            'isAlive': true,
            'avatar': 0,
            'role': 'PACK',
            'word': 'Coffee',
          },
          {
            'id': 's2',
            'name': 'Bob',
            'isHost': false,
            'isAlive': false,
            'avatar': 1,
            'role': 'GLITCH',
            'word': 'You are The gLiTcH',
          },
        ],
        'descriptions': [
          {'playerId': 's1', 'name': 'Alice', 'text': 'Warm drink'},
        ],
        'previousRounds': [],
        'votes': {'s1': 's2'},
      });

      expect(room.id, 'ABC123');
      expect(room.status, 'GAMEOVER');
      expect(room.phase, 'GAMEOVER');
      expect(room.winners, 'PACK');
      expect(room.wordPair, ['Coffee', 'Tea']);
      expect(room.config.ucCount, 2);
      expect(room.config.mrWhiteCount, 1);
      expect(room.config.showRole, isTrue);

      expect(room.findMe('s2', 'WrongName')?.name, 'Bob');
      expect(room.findMe('stale-id', 'Alice')?.id, 's1');
      expect(room.findMe('missing-id', 'MissingName'), isNull);
    });

    test('provides safe defaults when optional fields are omitted and checks currentPlayer bounds', () {
      final room = Room.fromJson({
        'id': 'XYZ999',
        'status': 'LOBBY',
        'players': [
          {'id': 's1', 'name': 'Solo', 'avatar': 2},
        ],
        'currentTurnIndex': 5,
      });

      expect(room.config.ucCount, 1);
      expect(room.config.mrWhiteCount, 0);
      expect(room.config.showRole, isFalse);
      expect(room.winners, isNull);
      expect(room.wordPair, isNull);
      expect(room.currentPlayer, isNull);
    });
  });

  group('SigmaBluffApp and Screen widget tests', () {
    testWidgets('renders SigmaBluffApp with MultiProvider and LandingScreen actions', (WidgetTester tester) async {
      final fakeSocket = FakeSocketService();
      final provider = GameProvider(socketService: fakeSocket);
      addTearDown(provider.dispose);

      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<GameProvider>.value(value: provider),
          ],
          child: const SigmaBluffApp(),
        ),
      );

      await tester.pumpAndSettle();

      expect(find.byType(LandingScreen), findsOneWidget);
      expect(find.text('SIGMA\nBLUFF'), findsOneWidget);
      expect(find.text('Your Agent Name'), findsOneWidget);
      expect(find.text('CREATE MISSION'), findsOneWidget);
      expect(find.text('JOIN MISSION'), findsOneWidget);

      await tester.tap(find.text('JOIN MISSION'));
      await tester.pumpAndSettle();

      expect(find.text('Room Code or Invite Link'), findsOneWidget);
      expect(find.text('Join Mission'), findsOneWidget);
    });

    testWidgets('LobbyScreen safely handles missing me lookup and routes to GameScreen on GAMEOVER when not inLobby',
        (WidgetTester tester) async {
      final fakeSocket = FakeSocketService();
      fakeSocket.socketId = 'other-socket';
      final provider = GameProvider(socketService: fakeSocket);
      addTearDown(provider.dispose);

      fakeSocket.trigger(AppConstants.onFullSync, {
        'room': {
          'id': 'ROOM1',
          'status': 'LOBBY',
          'phase': '',
          'players': [
            {'id': 'host-1', 'name': 'Host', 'isHost': true, 'isAlive': true, 'avatar': 0},
          ],
        },
      });

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: LobbyScreen()),
        ),
      );
      await tester.pump(const Duration(seconds: 1));

      // Non-host / absent me should not show host controls
      expect(find.text('START MISSION'), findsNothing);
      expect(find.text('Waiting for host to start...'), findsOneWidget);

      // Rejoining while room is GAMEOVER and me.inLobby is false navigates to GameScreen
      fakeSocket.socketId = 'host-1';
      fakeSocket.trigger(AppConstants.onFullSync, {
        'room': {
          'id': 'ROOM1',
          'status': 'GAMEOVER',
          'phase': 'GAMEOVER',
          'winners': 'PACK',
          'players': [
            {
              'id': 'host-1',
              'name': 'Host',
              'isHost': true,
              'isAlive': true,
              'inLobby': false,
              'role': 'PACK',
              'word': 'Apple',
              'avatar': 0,
            },
            {
              'id': 'p2',
              'name': 'GlitchPlayer',
              'isHost': false,
              'isAlive': false,
              'inLobby': false,
              'role': 'GLITCH',
              'word': 'You are The gLiTcH',
              'avatar': 1,
            },
          ],
        },
      });

      await tester.pumpAndSettle();

      expect(find.byType(GameScreen), findsOneWidget);
      expect(find.text('THE PACK WINS!'), findsOneWidget);
      expect(find.text('The gLiTcH'), findsWidgets);
      expect(find.text('RETURN TO LOBBY'), findsWidgets);
    });

    testWidgets('GameScreen enforces showRole in role dialog and guards isMyTurn for eliminated player',
        (WidgetTester tester) async {
      final fakeSocket = FakeSocketService();
      fakeSocket.socketId = 'p1';
      final provider = GameProvider(socketService: fakeSocket);
      addTearDown(provider.dispose);

      await provider.setPlayerName('Alice');
      fakeSocket.trigger(AppConstants.onFullSync, {
        'room': {
          'id': 'ROOM2',
          'status': 'PLAYING',
          'phase': 'DESCRIPTION',
          'currentTurnIndex': 0,
          'round': 1,
          'config': {'ucCount': 1, 'mrWhiteCount': 0, 'showRole': false},
          'players': [
            {'id': 'p1', 'name': 'Alice', 'isHost': true, 'isAlive': false, 'avatar': 0},
            {'id': 'p2', 'name': 'Bob', 'isHost': false, 'isAlive': true, 'avatar': 1},
          ],
        },
      });
      fakeSocket.trigger(AppConstants.onYourInfo, {
        'role': 'PACK',
        'word': 'Ocean',
      });

      await tester.pumpWidget(
        ChangeNotifierProvider<GameProvider>.value(
          value: provider,
          child: const MaterialApp(home: GameScreen()),
        ),
      );
      await tester.pump(const Duration(milliseconds: 500));

      // Eliminated player cannot submit description even if currentTurnIndex points to them
      expect(find.text('Describe...'), findsNothing);
      expect(find.text('Waiting for Alice...'), findsOneWidget);

      // Open Role Dialog: showRole == false hides role
      await tester.tap(find.byIcon(Icons.info_outline));
      await tester.pump(const Duration(milliseconds: 300));

      expect(find.text('ROLE: HIDDEN (Word Only)'), findsOneWidget);
      expect(find.text('WORD: Ocean'), findsOneWidget);
    });
  });
}
