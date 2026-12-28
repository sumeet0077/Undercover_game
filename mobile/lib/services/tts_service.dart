import 'dart:async';
import 'dart:io';
import 'package:flutter/foundation.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:shared_preferences/shared_preferences.dart';

class TtsService {
  // Singleton pattern
  static final TtsService instance = TtsService._internal();

  factory TtsService() {
    return instance;
  }

  TtsService._internal();

  static const String _prefsKey = 'ttsMuted';

  FlutterTts? _flutterTts;
  bool _isInitialized = false;
  Future<void>? _initFuture;
  bool _ttsMuted = false;

  bool _isSpeaking = false;
  final List<String> _queue = [];

  // Deduplication state
  String? _lastSpokenText;
  DateTime? _lastSpokenTime;

  bool get isMuted => _ttsMuted;

  Future<void> loadMutePreference() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      _ttsMuted = prefs.getBool(_prefsKey) ?? false;
    } catch (e) {
      debugPrint("[TTS] Failed loading mute preference: $e");
    }
  }

  Future<void> setMuted(bool muted) async {
    _ttsMuted = muted;
    if (muted) {
      await stop();
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(_prefsKey, muted);
    } catch (e) {
      debugPrint("[TTS] Failed saving mute preference: $e");
    }
  }

  Future<void> toggleMute() async {
    await setMuted(!_ttsMuted);
  }

  /// Initialize TTS engine and "warm up" on Android
  Future<void> init() {
    if (_isInitialized) return Future.value();
    if (_initFuture != null) return _initFuture!;

    _initFuture = _initCore();
    return _initFuture!;
  }

  Future<void> _initCore() async {
    await loadMutePreference();
    try {
      debugPrint("[TTS] Initializing...");
      final tts = _flutterTts ??= FlutterTts();

      // Basic Setup
      await tts.setLanguage("en-US");
      await tts.setSpeechRate(0.5); // Slower for clarity
      await tts.setVolume(1.0);
      await tts.setPitch(1.0);

      // Crucial for serialized playback
      await tts.awaitSpeakCompletion(true);

      // Setup Listeners
      tts.setStartHandler(() {
        debugPrint("[TTS] Started playing");
        _isSpeaking = true;
      });

      tts.setCompletionHandler(() {
        debugPrint("[TTS] Completed");
        _isSpeaking = false;
        _processQueue(); // Play next
      });

      tts.setErrorHandler((msg) {
        debugPrint("[TTS] Error: $msg");
        _isSpeaking = false;
        Future.delayed(const Duration(milliseconds: 500), _processQueue);
      });

      // Voice Selection (Heuristic preference for Female voice)
      try {
        var voices = await tts.getVoices;
        if (voices != null && voices is List) {
          final voice = voices.firstWhere((v) {
            final name = v['name'].toString().toLowerCase();
            return name.contains('female') ||
                name.contains('samantha') ||
                name.contains('en-us-x-sfg');
          }, orElse: () => null);

          if (voice != null) {
            await tts.setVoice({"name": voice["name"], "locale": voice["locale"]});
            debugPrint("[TTS] Set voice to: ${voice['name']}");
          }
        }
      } catch (e) {
        debugPrint("[TTS] Voice selection failed: $e");
      }

      _isInitialized = true;

      // ANDROID WARMUP: Bind the service immediately
      if (Platform.isAndroid && !_ttsMuted) {
        debugPrint("[TTS] Warming up Android engine...");
        await tts.speak(" ");
      }
    } catch (e) {
      debugPrint("[TTS] Init failed: $e");
      _initFuture = null;
    }
  }

  /// Add message to queue and play if idle
  Future<void> speak(String text) async {
    if (_ttsMuted || text.trim().isEmpty) return;

    // Deduplication Logic: Ignore if same text requested within last 2 seconds
    final now = DateTime.now();
    if (_lastSpokenText == text && _lastSpokenTime != null) {
      final diff = now.difference(_lastSpokenTime!).inMilliseconds;
      if (diff < 2000) {
        debugPrint("[TTS] Ignored duplicate speech request: $text");
        return;
      }
    }

    _lastSpokenText = text;
    _lastSpokenTime = now;

    if (!_isInitialized) await init();
    if (_ttsMuted) return;

    debugPrint("[TTS] Queued: $text");
    _queue.add(text);
    _processQueue();
  }

  void _processQueue() async {
    if (_ttsMuted || _isSpeaking || _queue.isEmpty) return;

    final text = _queue.removeAt(0);
    _isSpeaking = true;

    try {
      debugPrint("[TTS] Speaking: $text");
      final tts = _flutterTts ??= FlutterTts();
      var result = await tts.speak(text);
      if (result == 0) {
        debugPrint("[TTS] Speak returned 0. Retrying...");
        await Future.delayed(const Duration(milliseconds: 500));
        if (_ttsMuted) {
          _isSpeaking = false;
          return;
        }
        result = await tts.speak(text);
      }
      if (_ttsMuted || result == 0 || result == null) {
        _isSpeaking = false;
        _processQueue();
      }
    } catch (e) {
      debugPrint("[TTS] Speak exception: $e");
      _isSpeaking = false;
      _processQueue();
    }
  }

  Future<void> stop() async {
    _queue.clear();
    _isSpeaking = false;
    try {
      await _flutterTts?.stop();
    } catch (e) {
      debugPrint("[TTS] Stop warning: $e");
    }
  }
}
