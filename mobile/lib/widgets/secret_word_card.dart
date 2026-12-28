import 'dart:async';
import 'package:flutter/material.dart';
import '../core/theme.dart';

class SecretWordCard extends StatefulWidget {
  final String? word;
  final String? role;
  final bool showRole;
  final bool compact;
  final Duration autoHideDuration;

  const SecretWordCard({
    super.key,
    required this.word,
    this.role,
    this.showRole = false,
    this.compact = false,
    this.autoHideDuration = const Duration(seconds: 4),
  });

  @override
  State<SecretWordCard> createState() => _SecretWordCardState();
}

class _SecretWordCardState extends State<SecretWordCard> {
  bool _revealed = false;
  bool _isHolding = false;
  double _progress = 0.0;
  Timer? _countdownTimer;
  int _elapsedMs = 0;

  @override
  void didUpdateWidget(covariant SecretWordCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.word != widget.word || oldWidget.role != widget.role) {
      _countdownTimer?.cancel();
      _revealed = false;
      _isHolding = false;
      _progress = 0.0;
    }
  }

  @override
  void dispose() {
    _countdownTimer?.cancel();
    super.dispose();
  }

  void _startAutoHide() {
    _countdownTimer?.cancel();
    _elapsedMs = 0;
    setState(() {
      _revealed = true;
      _progress = 1.0;
    });

    final totalMs = widget.autoHideDuration.inMilliseconds;
    const stepMs = 50;
    _countdownTimer = Timer.periodic(const Duration(milliseconds: stepMs), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_isHolding) {
        _elapsedMs = 0;
        if (_progress != 1.0) {
          setState(() => _progress = 1.0);
        }
        return;
      }
      _elapsedMs += stepMs;
      final remaining = (totalMs - _elapsedMs) / totalMs;
      if (remaining <= 0) {
        timer.cancel();
        setState(() {
          _revealed = false;
          _progress = 0.0;
        });
      } else {
        setState(() => _progress = remaining.clamp(0.0, 1.0));
      }
    });
  }

  void _hideNow() {
    _countdownTimer?.cancel();
    if (!mounted) return;
    setState(() {
      _revealed = false;
      _isHolding = false;
      _progress = 0.0;
    });
  }

  void _togglePeek() {
    if (_revealed) {
      _hideNow();
    } else {
      _startAutoHide();
    }
  }

  String _formatRole(String r) {
    switch (r) {
      case 'PACK':
        return 'The Pack';
      case 'SIGMA':
        return 'The Sigma';
      case 'GLITCH':
        return 'The gLiTcH';
      default:
        return r;
    }
  }

  @override
  Widget build(BuildContext context) {
    final canShowRole = (widget.showRole || widget.role == 'GLITCH') && widget.role != null;

    return GestureDetector(
      onTap: _togglePeek,
      onLongPressStart: (_) {
        _isHolding = true;
        _startAutoHide();
      },
      onLongPressEnd: (_) {
        _isHolding = false;
        _hideNow();
      },
      child: Container(
        width: double.infinity,
        margin: widget.compact
            ? const EdgeInsets.fromLTRB(16, 12, 16, 8)
            : const EdgeInsets.all(16),
        padding: EdgeInsets.all(widget.compact ? 12 : 16),
        decoration: BoxDecoration(
          gradient: const LinearGradient(colors: [AppTheme.surface, AppTheme.background]),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: _revealed ? AppTheme.primary.withValues(alpha: 0.6) : Colors.white12,
          ),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  _revealed ? 'SECRET INTEL (TAP TO HIDE)' : 'TAP OR HOLD TO PEEK',
                  style: const TextStyle(
                    color: AppTheme.textMuted,
                    fontSize: 10,
                    letterSpacing: 1.5,
                  ),
                ),
                Icon(
                  _revealed ? Icons.visibility : Icons.visibility_off,
                  size: 16,
                  color: _revealed ? AppTheme.primary : Colors.white38,
                ),
              ],
            ),
            SizedBox(height: widget.compact ? 4 : 8),
            Text(
              _revealed ? (widget.word ?? '???') : 'TAP / HOLD TO REVEAL',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: widget.compact ? 16 : 24,
                fontWeight: FontWeight.bold,
                color: _revealed ? Colors.white : Colors.white24,
                letterSpacing: _revealed ? 0.8 : 3.0,
              ),
            ),
            if (_revealed && canShowRole) ...[
              const SizedBox(height: 4),
              Text(
                _formatRole(widget.role!),
                style: const TextStyle(
                  color: AppTheme.primary,
                  fontSize: 12,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ],
            if (_revealed) ...[
              const SizedBox(height: 8),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: _progress,
                  minHeight: 3,
                  backgroundColor: Colors.white12,
                  valueColor: const AlwaysStoppedAnimation<Color>(AppTheme.primary),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
