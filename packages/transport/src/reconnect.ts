export interface ReconnectOptions {
  maxRetries: number;
  baseDelay: number;
  onReconnect: () => Promise<void>;
  onFailed: () => void;
}

export interface ReconnectController {
  schedule(): void;
  cancel(): void;
  reset(): void;
}

export function createReconnect(options: ReconnectOptions): ReconnectController {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    schedule() {
      if (attempt >= options.maxRetries) {
        options.onFailed();
        return;
      }

      // Exponential backoff with jitter: base * 2^attempt + random(0..base)
      const delay =
        options.baseDelay * Math.pow(2, Math.min(attempt, 6)) +
        Math.random() * options.baseDelay;

      attempt++;

      timer = setTimeout(async () => {
        try {
          await options.onReconnect();
        } catch {
          // Retry again
          this.schedule();
        }
      }, delay);
    },

    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },

    reset() {
      attempt = 0;
    },
  };
}
