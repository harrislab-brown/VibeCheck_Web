import React from 'react';
import store from '../redux/store';
import { Button } from '@nextui-org/react';
import { useAppDispatch, useAppSelector } from '../redux/hooks';
import {
  AppConfig,
  extractConfig,
  downloadConfig,
  loadConfigFromFile,
} from '../utils/configUtils';
import { loadPlotConfig } from '../features/plotSlice';
import { loadSensorConfig } from '../features/sensorSlice';
import { loadFFTConfig } from '../features/fftSlice';
import { loadWavegenConfig } from '../features/wavegenSlice';
import { loadStrobeConfig } from '../features/strobeSlice';
import { loadDataConfig } from '../features/dataSlice';
import { sendSerialData } from '../features/serialOutputSlice';

const ConfigManagerComponent: React.FC = () => {
  const dispatch = useAppDispatch();
  const isConnected = useAppSelector((s) => s.serial.isConnected);

  const sendConfigToHardware = (config: AppConfig) => {
    const { sensor, wavegen, strobe } = config;

    Object.entries(sensor).forEach(([sensorNumStr, s]) => {
      const sensorNum = parseInt(sensorNumStr);
      dispatch(sendSerialData(`sensor ${sensorNum} ${s.isEnabled ? 'start' : 'stop'} accel\n`));
      dispatch(sendSerialData(`sensor ${sensorNum} set accel range ${s.accelerationRange}\n`));
      dispatch(sendSerialData(`sensor ${sensorNum} set accel odr ${s.sampleRate}\n`));
    });

    dispatch(sendSerialData(wavegen.isEnabled ? 'wavegen start' : 'wavegen stop'));
    dispatch(sendSerialData(`wavegen set waveform ${wavegen.waveform}`));
    dispatch(sendSerialData(`wavegen set frequency ${wavegen.frequency}`));
    dispatch(sendSerialData(`wavegen set amplitude ${wavegen.amplitude}`));

    dispatch(sendSerialData(strobe.isEnabled ? 'strobe start' : 'strobe stop'));
    dispatch(sendSerialData(`strobe set frequency ${strobe.frequency}`));
    const calculatedExposure = (1 / strobe.frequency) * (strobe.exposure / 100) * 1000;
    dispatch(sendSerialData(`strobe set exposure ${calculatedExposure}`));
    dispatch(sendSerialData(`strobe set phase ${strobe.phase}`));
  };

  const applyConfig = (config: AppConfig) => {
    dispatch(loadPlotConfig(config.plot));
    dispatch(loadSensorConfig(config.sensor));
    dispatch(loadFFTConfig(config.fft));
    dispatch(loadWavegenConfig(config.wavegen));
    dispatch(loadStrobeConfig(config.strobe));
    dispatch(loadDataConfig(config.data));
    if (isConnected) {
      sendConfigToHardware(config);
    }
  };

  const handleSave = () => {
    const config = extractConfig(store.getState());
    downloadConfig(config);
  };

  const handleLoad = async () => {
    try {
      const config = await loadConfigFromFile();
      applyConfig(config);
    } catch (err) {
      console.error('Failed to load config:', err);
    }
  };

  return (
    <div className="flex gap-2">
      <Button size="sm" color="primary" onPress={handleSave}>
        Save Config
      </Button>
      <Button size="sm" color="secondary" onPress={handleLoad}>
        Load Config
      </Button>
    </div>
  );
};

export default ConfigManagerComponent;
