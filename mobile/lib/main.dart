import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'core/constants.dart';
import 'core/theme.dart';
import 'providers/game_provider.dart';
import 'providers/pass_and_play_provider.dart';
import 'screens/landing_screen.dart';
import 'utils/invite_parser.dart';

void main() {
  runApp(
    MultiProvider(
      providers: [
        ChangeNotifierProvider(create: (_) => GameProvider()),
        ChangeNotifierProvider(create: (_) => PassAndPlayProvider()),
      ],
      child: const SigmaBluffApp(),
    ),
  );
}

class SigmaBluffApp extends StatefulWidget {
  const SigmaBluffApp({super.key});

  @override
  State<SigmaBluffApp> createState() => _SigmaBluffAppState();
}

class _SigmaBluffAppState extends State<SigmaBluffApp> {
  static const MethodChannel _deepLinkChannel = MethodChannel(AppConstants.deepLinkChannel);

  @override
  void initState() {
    super.initState();
    _initDeepLinks();
  }

  Future<void> _initDeepLinks() async {
    final uriRoom = Uri.base.queryParameters['room'] ?? Uri.base.queryParameters['code'];
    final uriServer = Uri.base.queryParameters['server'];
    if ((uriRoom != null && uriRoom.isNotEmpty) || (uriServer != null && uriServer.isNotEmpty)) {
      _handleDeepLink(Uri.base.toString());
    }

    _deepLinkChannel.setMethodCallHandler((call) async {
      if (call.method == 'onDeepLink') {
        _handleDeepLink(call.arguments?.toString());
      }
    });

    try {
      final initialLink = await _deepLinkChannel.invokeMethod<String>('getInitialLink');
      if (initialLink != null && initialLink.isNotEmpty) {
        _handleDeepLink(initialLink);
      }
    } on MissingPluginException {
      // Expected in widget tests or platforms without native deep-link handler
    } catch (_) {}
  }

  void _handleDeepLink(String? rawLink) {
    final details = parseRoomInviteDetails(rawLink);
    if ((details.roomId != null || details.serverUrl != null) && mounted) {
      context.read<GameProvider>().setPendingInvite(
            details.roomId,
            serverUrl: details.serverUrl,
          );
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'SigmaBluff',
      theme: AppTheme.darkTheme,
      home: const LandingScreen(),
      debugShowCheckedModeBanner: false,
    );
  }
}
