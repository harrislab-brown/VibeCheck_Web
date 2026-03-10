import { RootState } from '../redux/store';
import { SensorStateMap } from '../features/sensorSlice';
import { WavegenState } from '../features/wavegenSlice';
import { StrobeState } from '../features/strobeSlice';

export interface AppConfig {
  version: 1;
  plot: {
    timeWindowMs: number;
    autoRange: boolean;
    yMin: number;
    yMax: number;
    triggerChannel: number;
    triggerAxis: 'x' | 'y' | 'z';
    triggerLevel: number;
    useTrigger: boolean;
  };
  sensor: SensorStateMap;
  fft: RootState['fft'];
  wavegen: WavegenState;
  strobe: StrobeState;
  data: {
    Filtering: boolean;
    cutoff: number;
    order: number;
    Decimating: boolean;
    SamplingFactor: number;
  };
}

export function extractConfig(state: RootState): AppConfig {
  const { plot, sensor, fft, wavegen, strobe, data } = state;
  return {
    version: 1,
    plot: {
      timeWindowMs: plot.timeWindowMs,
      autoRange: plot.autoRange,
      yMin: plot.yMin,
      yMax: plot.yMax,
      triggerChannel: plot.triggerChannel,
      triggerAxis: plot.triggerAxis,
      triggerLevel: plot.triggerLevel,
      useTrigger: plot.useTrigger,
    },
    sensor,
    fft,
    wavegen,
    strobe,
    data: {
      Filtering: data.Filtering as boolean,
      cutoff: data.cutoff,
      order: data.order,
      Decimating: data.Decimating as boolean,
      SamplingFactor: data.SamplingFactor,
    },
  };
}

export function downloadConfig(config: AppConfig, filename: string = 'vibecheck-config.json'): void {
  const json = JSON.stringify(config, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function loadConfigFromFile(): Promise<AppConfig> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        reject(new Error('No file selected'));
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const parsed = JSON.parse(e.target?.result as string);
          if (parsed.version !== 1) {
            reject(new Error('Unsupported config version'));
            return;
          }
          resolve(parsed as AppConfig);
        } catch {
          reject(new Error('Invalid config file'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsText(file);
    };
    input.click();
  });
}

const LOCAL_STORAGE_KEY = 'vibecheck-config';

export function saveConfigToLocalStorage(config: AppConfig): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // localStorage may be unavailable; ignore
  }
}

export function loadConfigFromLocalStorage(): AppConfig | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed.version !== 1) return null;
    return parsed as AppConfig;
  } catch {
    return null;
  }
}
