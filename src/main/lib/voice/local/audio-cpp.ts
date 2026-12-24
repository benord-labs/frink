import koffi, { type TypeObject } from 'koffi';

// Adapted from T3 Code's audio.cpp bindings (MIT, see THIRD_PARTY_LICENSES.md).

/** Samples in [-1, 1], one channel after another within each frame. */
type Audio = { samples: Float32Array; sampleRate: number; channels: number };

/** How koffi hands over a native pointer. */
type Pointer = bigint | null;

export type SpeechModel = {
  /** Speaks the whole text in one call, which blocks the thread. */
  speak: (text: string, language: string, options: Record<string, string>) => Audio;
};

/** The parts of audio.cpp's C interface that speaking and listening need. */
function bind(libraryPath: string) {
  const lib = koffi.load(libraryPath);
  const handle = () => koffi.pointer(koffi.opaque());
  const out = (type: string | TypeObject) => koffi.out(koffi.pointer(type));
  const [Registry, Model, Session, Request, Result, Event] = Array.from({ length: 6 }, handle);
  const Backend = koffi.struct({ backend: 'const char *', device: 'int', threads: 'int' });
  const audioOut = [out('void *'), out('size_t'), out('int'), out('int')];
  return {
    abiVersion: lib.func('audiocpp_abi_version', 'uint32_t', []),
    lastError: lib.func('audiocpp_last_error', 'const char *', []),
    statusString: lib.func('audiocpp_status_string', 'const char *', ['int']),
    registryCreate: lib.func('audiocpp_registry_create', 'int', ['const char *', out(Registry)]),
    modelLoad: lib.func('audiocpp_model_load', 'int', [
      Registry,
      'const char *',
      'void *',
      'void *',
      out(Model),
    ]),
    sessionCreate: lib.func('audiocpp_session_create', 'int', [
      Model,
      'const char *',
      'const char *',
      koffi.pointer(Backend),
      'void *',
      out(Session),
    ]),
    sessionRun: lib.func('audiocpp_session_run', 'int', [Session, Request, out(Result)]),
    resultFree: lib.func('audiocpp_result_free', 'void', [Result]),
    namedAudioCount: lib.func('audiocpp_result_named_audio_count', 'size_t', [Result]),
    resultAudio: lib.func('audiocpp_result_audio', 'int', [Result, ...audioOut]),
    namedAudio: lib.func('audiocpp_result_named_audio', 'int', [
      Result,
      'size_t',
      out('const char *'),
      ...audioOut,
    ]),
    requestCreate: lib.func('audiocpp_request_create', Request, []),
    requestFree: lib.func('audiocpp_request_free', 'void', [Request]),
    requestSetText: lib.func('audiocpp_request_set_text', 'int', [
      Request,
      'const char *',
      'const char *',
    ]),
    requestSetOption: lib.func('audiocpp_request_set_option', 'int', [
      Request,
      'const char *',
      'const char *',
    ]),
    requestSetAudio: lib.func('audiocpp_request_set_audio', 'int', [
      Request,
      'const float *',
      'size_t',
      'int',
      'int',
    ]),
    resultText: lib.func('audiocpp_result_text', 'int', [
      Result,
      out('const char *'),
      out('const char *'),
    ]),
    resultSchema: lib.func('audiocpp_result_custom_schema', 'int', [
      Result,
      out('const char *'),
      out('const char *'),
    ]),
    streamStart: lib.func('audiocpp_stream_start', 'int', [Session, Request]),
    streamPush: lib.func('audiocpp_stream_push', 'int', [
      Session,
      'const float *',
      'size_t',
      'int',
      'int',
      'int64_t',
      out(Event),
    ]),
    eventFree: lib.func('audiocpp_event_free', 'void', [Event]),
    activityCount: lib.func('audiocpp_event_voice_activity_count', 'size_t', [Event]),
    activity: lib.func('audiocpp_event_voice_activity', 'int', [
      Event,
      'size_t',
      out('int'),
      out('int64_t'),
      out('float'),
    ]),
  };
}

/** Loads the engine. Nothing it opens is freed: the process that calls this is ended instead. */
export function openEngine(libraryPath: string) {
  const native = bind(libraryPath);
  // The major version these signatures describe.
  if (native.abiVersion() >>> 16 !== 0) throw new Error('Unsupported audio.cpp version');
  const check = (status: number, step: string) => {
    if (status === 0) return;
    const reason = native.lastError() || native.statusString(status);
    throw new Error(`audio.cpp ${step} failed: ${reason}`);
  };
  const registry = [null];
  check(native.registryCreate(null, registry), 'start');

  /** Loads a model onto `backend`, ready for one kind of task. */
  function session(
    modelPath: string,
    task: 'tts' | 'asr' | 'vad' | 'turn',
    mode: 'offline' | 'streaming',
    backend: string,
    threads: number,
  ): Pointer {
    const model = [null];
    check(native.modelLoad(registry[0], modelPath, null, null, model), `${task} model load`);
    const opened = [null];
    const config = { backend, device: 0, threads };
    check(
      native.sessionCreate(model[0], task, mode, config, null, opened),
      `${task} ${backend} open`,
    );
    return opened[0];
  }

  return { native, check, session };
}

export function openSpeechModel(
  libraryPath: string,
  modelPath: string,
  backend: string,
  threads: number,
): SpeechModel {
  const { native, check, session } = openEngine(libraryPath);
  const voice = session(modelPath, 'tts', 'offline', backend, threads);

  const readAudio = (result: Pointer): Audio => {
    const [samples, frames, sampleRate, channels] = [[null], [0], [0], [0]];
    check(
      Number(native.namedAudioCount(result)) > 0
        ? native.namedAudio(result, 0, [''], samples, frames, sampleRate, channels)
        : native.resultAudio(result, samples, frames, sampleRate, channels),
      'audio read',
    );
    const length = Number(frames[0]) * channels[0];
    return {
      // decode copies the samples, so they outlive the result.
      samples: length
        ? koffi.decode(samples[0], koffi.array('float', length, 'Typed'))
        : new Float32Array(),
      sampleRate: sampleRate[0],
      channels: channels[0],
    };
  };

  return {
    speak(text, language, options) {
      const request = native.requestCreate();
      const result = [null];
      try {
        check(native.requestSetText(request, text, language), 'text');
        for (const [key, value] of Object.entries(options))
          check(native.requestSetOption(request, key, value), key);
        check(native.sessionRun(voice, request, result), 'speech');
        return readAudio(result[0]);
      } finally {
        if (result[0]) native.resultFree(result[0]);
        native.requestFree(request);
      }
    },
  };
}
