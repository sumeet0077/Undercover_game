import 'dart:async';
import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

class AudioService {
  static final AudioService instance = AudioService._internal();
  factory AudioService() => instance;
  AudioService._internal();

  static const String _prefsKey = 'sfxMuted';

  AudioPlayer? _player;
  bool _sfxMuted = false;
  bool _initialized = false;

  bool get isMuted => _sfxMuted;

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;
    try {
      final prefs = await SharedPreferences.getInstance();
      _sfxMuted = prefs.getBool(_prefsKey) ?? false;
    } catch (e) {
      debugPrint('[AudioService] Failed loading mute preference: $e');
    }
  }

  Future<void> setMuted(bool muted) async {
    _sfxMuted = muted;
    if (muted && _player != null) {
      try {
        await _player!.stop().timeout(const Duration(milliseconds: 200));
      } catch (_) {}
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefsKey, muted);
    } catch (e) {
      debugPrint('[AudioService] Failed saving mute preference: $e');
    }
  }

  Future<void> toggleMute() async {
    await setMuted(!_sfxMuted);
  }

  Future<void> playWinSound(String? winners) async {
    if (_sfxMuted) return;
    final isPackWin = winners == 'PACK';
    await _playAsset(isPackWin ? 'sounds/civilian_win.wav' : 'sounds/undercover_win.wav');
  }

  Future<void> playEliminationSound(String? role) async {
    if (_sfxMuted) return;
    final isPackEliminated = role == 'PACK';
    await _playAsset(isPackEliminated ? 'sounds/undercover_win.wav' : 'sounds/civilian_win.wav');
  }

  Future<void> _playAsset(String assetPath) async {
    final completer = Completer<void>();
    runZonedGuarded(
      () async {
        try {
          _player ??= AudioPlayer();
          await _player!.play(AssetSource(assetPath));
        } catch (e) {
          _player = null;
          debugPrint('[AudioService] Sound playback skipped/failed ($assetPath): $e');
        } finally {
          if (!completer.isCompleted) completer.complete();
        }
      },
      (error, _) {
        _player = null;
        debugPrint('[AudioService] Audio zone skipped/failed ($assetPath): $error');
        if (!completer.isCompleted) completer.complete();
      },
    );
    return completer.future;
  }

  void dispose() {
    try {
      _player?.dispose();
    } catch (_) {}
    _player = null;
  }
}
