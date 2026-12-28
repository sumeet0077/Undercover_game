import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/theme.dart';
import '../utils/invite_parser.dart';
import '../utils/qr_code.dart';

class QrInviteDialog extends StatelessWidget {
  final String roomId;
  final String? serverUrl;

  const QrInviteDialog({
    super.key,
    required this.roomId,
    this.serverUrl,
  });

  @override
  Widget build(BuildContext context) {
    final deepLink = buildDeepLink(roomId, serverUrl: serverUrl);
    final webLink = buildWebInviteLink(roomId, serverUrl: serverUrl);

    return AlertDialog(
      backgroundColor: AppTheme.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      title: const Text(
        'INVITE AGENTS',
        textAlign: TextAlign.center,
        style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
              ),
              child: QrCodeWidget(data: deepLink, size: 180),
            ),
            const SizedBox(height: 16),
            Text(
              roomId,
              style: const TextStyle(
                color: AppTheme.primary,
                fontSize: 28,
                fontWeight: FontWeight.w900,
                letterSpacing: 4,
              ),
            ),
            const SizedBox(height: 6),
            SelectableText(
              deepLink,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white54, fontSize: 11),
            ),
          ],
        ),
      ),
      actions: [
        TextButton.icon(
          onPressed: () {
            Clipboard.setData(ClipboardData(text: roomId));
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Room code copied!')),
            );
          },
          icon: const Icon(Icons.copy, size: 16),
          label: const Text('Copy Code'),
        ),
        TextButton.icon(
          onPressed: () {
            Clipboard.setData(ClipboardData(text: webLink));
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Web invite link copied!')),
            );
          },
          icon: const Icon(Icons.public, size: 16),
          label: const Text('Copy Web Link'),
        ),
        ElevatedButton.icon(
          onPressed: () {
            Clipboard.setData(ClipboardData(text: deepLink));
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Invite link copied!')),
            );
          },
          icon: const Icon(Icons.link, size: 16),
          label: const Text('Copy Link'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
      ],
    );
  }
}
