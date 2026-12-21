import { Bot, Mic, MicOff, Send, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { ApiError } from '../api';

interface AskMatchPanelProps {
  onAsk: (question: string) => Promise<{
    answer: string;
    grounded: boolean;
    refused: boolean;
    source: string;
  }>;
}

interface QaItem {
  id: string;
  question: string;
  answer: string;
  refused: boolean;
  source: string;
}

interface SpeechRecognitionResultEventLike {
  results: {
    [index: number]: {
      [index: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((ev: SpeechRecognitionResultEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current score and run rate?',
  "What's the weather at the stadium?",
];

export function AskMatchPanel({ onAsk }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [items, setItems] = useState<QaItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const SpeechRecCtor =
    typeof window !== 'undefined'
      ? ((window as unknown as Record<string, unknown>).SpeechRecognition ||
          (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as
          | (new () => SpeechRecognitionLike)
          | undefined
      : undefined;

  const submitQuestion = async (rawQ: string) => {
    const trimmed = rawQ.trim();
    if (!trimmed) return;
    setAsking(true);
    setErrorMsg(null);
    try {
      const res = await onAsk(trimmed);
      setItems((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          question: trimmed,
          answer: res.answer,
          refused: res.refused,
          source: res.source,
        },
        ...prev,
      ]);
      setQuestion('');

      if (speakReplies && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        utter.rate = 1.05;
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to ask the match right now.');
    } finally {
      setAsking(false);
    }
  };

  const handleVoiceToggle = () => {
    if (!SpeechRecCtor) {
      setErrorMsg('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setErrorMsg(null);
    const recognition = new SpeechRecCtor();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setErrorMsg('Could not capture voice audio. Please check microphone permission.');
    };
    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-800 bg-[#111827] p-4 shadow-lg">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
            Ask the Match AI
          </h2>
        </div>

        <button
          type="button"
          onClick={() => setSpeakReplies((v) => !v)}
          aria-label={speakReplies ? 'Mute voice answers' : 'Read answers aloud'}
          title={speakReplies ? 'Voice answers ON' : 'Read answers aloud'}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ring-1 transition ${
            speakReplies
              ? 'bg-sky-500/20 text-sky-300 ring-sky-500/40'
              : 'bg-slate-800/80 text-slate-400 ring-slate-700 hover:text-slate-200'
          }`}
        >
          {speakReplies ? (
            <Volume2 className="h-3 w-3" aria-hidden="true" />
          ) : (
            <VolumeX className="h-3 w-3" aria-hidden="true" />
          )}
          <span>Speak</span>
        </button>
      </div>

      <p className="mb-2.5 text-[11px] text-slate-400">
        100% grounded in stored match data — never invents stats and refuses what the feed cannot answer.
      </p>

      {/* Quick question pills */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            disabled={asking}
            onClick={() => void submitQuestion(sample)}
            className="rounded-full border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-sky-500/60 hover:text-white"
          >
            {sample}
          </button>
        ))}
      </div>

      {/* Form with Voice Mic Button */}
      <form onSubmit={handleSubmit} className="mb-3 flex items-center gap-2">
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the live match
        </label>
        <input
          id="ask-match-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={listening ? 'Listening...' : 'Ask about top scorer, run rate, bowlers...'}
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
        />
        <button
          type="button"
          onClick={handleVoiceToggle}
          aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
          title={SpeechRecCtor ? 'Voice Ask the Match' : 'Voice not supported in this browser'}
          className={`inline-flex items-center justify-center rounded-xl px-2.5 py-2 ring-1 transition ${
            listening
              ? 'animate-pulse bg-rose-500 text-white ring-rose-400'
              : 'bg-slate-800 text-slate-200 ring-slate-700 hover:bg-slate-700'
          }`}
        >
          {listening ? (
            <MicOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
        <button
          type="submit"
          disabled={asking || !question.trim()}
          aria-label="Submit question"
          className="inline-flex items-center justify-center rounded-xl bg-sky-500 px-3 py-2 text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>

      {errorMsg && (
        <div role="alert" className="mb-2.5 rounded-lg bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="h-64 space-y-2.5 overflow-y-auto pr-1">
        {items.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
            Tap a quick question or use the microphone button to query live match facts.
          </div>
        ) : (
          items.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs"
            >
              <div className="font-semibold text-sky-300">Q: {item.question}</div>
              <p className="mt-1.5 leading-relaxed text-slate-100">{item.answer}</p>
              <div className="mt-2 flex items-center gap-2 text-[10px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                    item.refused
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  {item.refused ? 'Out-of-Scope Refusal' : 'Verified Live Stats'}
                </span>
                <span className="text-slate-500">engine: {item.source}</span>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
