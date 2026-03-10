import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Legend,
  ChartOptions,
  ChartData
} from 'chart.js';
import annotationPlugin from 'chartjs-plugin-annotation';
import { Line } from 'react-chartjs-2';
import { useAppSelector, useAppDispatch } from '../redux/hooks';
import { RootState } from '../redux/store';
import { updateMaxFrequencyFromSampleRate, updateWindowSizeFromSampleRate } from '../features/fftSlice';
import { computeFFT, applyAveraging, convertToLogScale, findPeaks, FFTResult, Peak } from '../utils/fftUtils';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Legend,
  annotationPlugin
);

interface FFTPlotComponentProps {
  title: string;
  updateInterval: number;
}

interface FFTData {
  [sensorAxis: string]: {
    frequencies: number[];
    magnitudes: number[];
    previousMagnitudes: number[] | null;
    peaks: Peak[];
    datasetLabel: string;
  };
}

interface TaggedPeak extends Peak {
  datasetLabel: string;
}

const FFTPlotComponent: React.FC<FFTPlotComponentProps> = ({
  title,
  updateInterval
}) => {
  const [chartData, setChartData] = useState<ChartData<'line'>>({
    labels: [],
    datasets: []
  });

  const fftDataRef = useRef<FFTData>({});
  const lastSampleRateRef = useRef<number | null>(null);
  const [visibilityVersion, setVisibilityVersion] = useState(0);
  const [allPeaks, setAllPeaks] = useState<TaggedPeak[]>([]);
  const chartRef = useRef<ChartJS<"line"> | null>(null);
  const dispatch = useAppDispatch();

  const fftSettings = useAppSelector((state: RootState) => state.fft);
  const allData = useAppSelector((state: RootState) => state.data.data);
  const isPaused = useAppSelector((state: RootState) => state.plot.isPaused);

  // Keep refs to latest values so the interval callback never needs to be re-registered
  // just because data arrived — avoiding the feedback loop at high sample rates
  const allDataRef = useRef(allData);
  const fftSettingsRef = useRef(fftSettings);
  useEffect(() => { allDataRef.current = allData; }, [allData]);
  useEffect(() => { fftSettingsRef.current = fftSettings; }, [fftSettings]);

  // Initialize window size on first load if adaptive mode and data is available
  useEffect(() => {
    if (fftSettings.enabled && fftSettings.adaptiveWindow && isNaN(fftSettings.windowSize) && allData.length > 0) {
      const sensorWithData = allData.find(d => d.dataPoints.length >= 2);
      if (sensorWithData) {
        const timeDiff = sensorWithData.dataPoints[sensorWithData.dataPoints.length - 1].timestamp -
                        sensorWithData.dataPoints[sensorWithData.dataPoints.length - 2].timestamp;
        const estimatedSampleRate = 1000000 / timeDiff;
        dispatch(updateWindowSizeFromSampleRate(estimatedSampleRate));
      }
    }
  }, [fftSettings.enabled, fftSettings.adaptiveWindow, fftSettings.windowSize, allData, dispatch]);

  // Color schemes
  const axisColors = {
    x: 'rgb(255, 99, 132)',  // Red for X-axis
    y: 'rgb(75, 192, 75)',   // Green for Y-axis
    z: 'rgb(54, 162, 235)'   // Blue for Z-axis
  };

  const sensorLineStyles = [
    'solid',    // Sensor 0
    'dashed',   // Sensor 1
    'dotted'    // Sensor 2
  ];

  const fftEnabled = fftSettings.enabled;

  useEffect(() => {
    if (!fftEnabled || isPaused) {
      setChartData({ labels: [], datasets: [] });
      fftDataRef.current = {}; // Clear FFT data when disabled
      return;
    }

    const updateFFT = () => {
      // Always read from refs so this callback doesn't need to be re-registered on every data update
      const currentSettings = fftSettingsRef.current;
      const currentData = allDataRef.current;

      try {
        const datasets: any[] = [];
        const newFFTData: FFTData = {};
        let dispatchedThisCycle = false;

      currentSettings.selectedSensors.forEach((sensorNum) => {
        const channelNum = sensorNum * 2; // Convert sensor number to channel number
        const sensorData = currentData.find((d) => d.channel === channelNum);

        // Safety check for window size
        const safeWindowSize = isNaN(currentSettings.windowSize) || currentSettings.windowSize <= 0 ? 512 : currentSettings.windowSize;

        // Estimate sample rate from any available data and dispatch adaptive updates.
        // This must happen regardless of whether there's enough data for FFT, so that
        // the window size can be corrected even when recovering from a high sample rate.
        if (!dispatchedThisCycle && sensorData && sensorData.dataPoints.length >= 2) {
          const pts = sensorData.dataPoints;
          const timeDiff = pts[pts.length - 1].timestamp - pts[pts.length - 2].timestamp;
          if (timeDiff > 0) {
            const estimatedRate = 1000000 / timeDiff;
            if (currentSettings.adaptiveWindow) {
              dispatch(updateWindowSizeFromSampleRate(estimatedRate));
            }
            if (currentSettings.autoFrequencyRange) {
              dispatch(updateMaxFrequencyFromSampleRate(estimatedRate));
            }
            lastSampleRateRef.current = estimatedRate;
          }
          dispatchedThisCycle = true;
        }

        if (sensorData && sensorData.dataPoints.length >= safeWindowSize) {
          const axes = ['x', 'y', 'z']; // Always show all axes

          axes.forEach((axis) => {
            const axisKey = axis as 'x' | 'y' | 'z';
            const sensorAxisKey = `sensor${sensorNum}_${axis}`;

            // Compute FFT for this sensor/axis combination
            const fftResult = computeFFT(
              sensorData.dataPoints,
              axisKey,
              safeWindowSize,
              currentSettings.windowFunction || 'hanning', // Fallback to hanning if undefined
              currentSettings.overlap
            );

            if (fftResult) {
              // Apply frequency range filtering
              let { frequencies, magnitudes } = fftResult;

              if (!currentSettings.autoFrequencyRange) {
                const filteredIndices = frequencies
                  .map((freq, index) => freq >= currentSettings.minFrequency && freq <= currentSettings.maxFrequency ? index : -1)
                  .filter(index => index !== -1);

                frequencies = filteredIndices.map(i => frequencies[i]);
                magnitudes = filteredIndices.map(i => magnitudes[i]);
              }

              // Apply averaging
              const previousMagnitudes = fftDataRef.current[sensorAxisKey]?.previousMagnitudes || null;
              const averagedMagnitudes = applyAveraging(
                magnitudes,
                previousMagnitudes,
                currentSettings.averaging,
                currentSettings.averagingFactor
              );

              // Apply scale conversion
              const displayMagnitudes = currentSettings.scaleType === 'logarithmic'
                ? convertToLogScale(averagedMagnitudes)
                : averagedMagnitudes;

              // Detect peaks if enabled
              const peaks = currentSettings.peakDetection
                ? findPeaks(
                    frequencies,
                    displayMagnitudes, // Use display magnitudes for peak detection
                    currentSettings.peakThreshold,
                    currentSettings.peakMinDistance,
                    currentSettings.peakMaxCount
                  )
                : [];

              // Store for next iteration
              const datasetLabel = `Sensor ${sensorNum} ${axis.toUpperCase()}`;
              newFFTData[sensorAxisKey] = {
                frequencies,
                magnitudes: averagedMagnitudes,
                previousMagnitudes: averagedMagnitudes,
                peaks,
                datasetLabel
              };

              // Create dataset for chart
              const color = axisColors[axisKey];
              const lineStyle = sensorLineStyles[sensorNum] || sensorLineStyles[0];

              datasets.push({
                label: datasetLabel,
                data: frequencies.map((freq, index) => ({
                  x: freq,
                  y: displayMagnitudes[index]
                })),
                borderColor: color,
                backgroundColor: color.replace('rgb', 'rgba').replace(')', ', 0.1)'),
                borderWidth: 2,
                pointRadius: 0, // No points for cleaner FFT display
                fill: false,
                borderDash: lineStyle === 'dashed' ? [5, 5] : lineStyle === 'dotted' ? [2, 2] : [],
                tension: 0.1,
              });
            }
          });
        }
      });

        // Collect all peaks for annotations, tagged with their dataset label
        const collectedPeaks: TaggedPeak[] = [];
        Object.values(newFFTData).forEach(data => {
          data.peaks.forEach(peak => collectedPeaks.push({ ...peak, datasetLabel: data.datasetLabel }));
        });
        setAllPeaks(collectedPeaks);

        fftDataRef.current = newFFTData;
        const newChartData: ChartData<'line'> = { datasets };
        setChartData(newChartData);
      } catch (error) {
        console.error('FFT Update Error:', error);
        // Reset on error to prevent getting stuck
        fftDataRef.current = {};
        setChartData({ labels: [], datasets: [] });
      }
    };

    const intervalId = setInterval(updateFFT, updateInterval);
    return () => clearInterval(intervalId);
  // Only re-register the interval when these stable values change.
  // allData and fftSettings are read via refs inside updateFFT to avoid
  // restarting the interval on every incoming data packet.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fftEnabled, isPaused, updateInterval, dispatch]);

  const options: ChartOptions<'line'> = useMemo(() => {
    return {
    responsive: true,
    maintainAspectRatio: false,
    spanGaps: true,
    scales: {
      y: {
        beginAtZero: false,
        title: {
          text: fftSettings.scaleType === 'logarithmic' ? "Magnitude (dB)" : "Magnitude",
          display: true,
          color: "white",
          font: {
            size: 16
          }
        },
        grid: {
          color: 'rgba(255, 255, 255, 0.1)'
        },
        ticks: {
          color: 'white'
        }
      },
      x: {
        type: 'linear',
        min: fftSettings.minFrequency,
        max: fftSettings.maxFrequency,
        title: {
          text: "Frequency (Hz)",
          display: true,
          color: "white",
          font: {
            size: 16
          }
        },
        grid: {
          color: 'rgba(255, 255, 255, 0.1)'
        },
        ticks: {
          color: 'white'
        }
      }
    },
    plugins: {
      title: {
        display: true,
        text: title,
        color: 'white',
        font: {
          size: 18
        }
      },
      legend: {
        display: true,
        labels: {
          color: 'white',
          usePointStyle: false
        },
        onClick: (e, legendItem, legend) => {
          // Default Chart.js toggle behaviour
          const index = legendItem.datasetIndex!;
          const chart = legend.chart;
          if (chart.isDatasetVisible(index)) {
            chart.hide(index);
          } else {
            chart.show(index);
          }
          // Bump version so annotations recompute based on new visibility
          setVisibilityVersion(v => v + 1);
        }
      },
      annotation: {
        annotations: fftSettings.peakDetection
          ? allPeaks
              .filter(peak => {
                const chart = chartRef.current;
                if (!chart) return true;
                const dsIndex = chart.data.datasets.findIndex(d => d.label === peak.datasetLabel);
                return dsIndex === -1 || chart.isDatasetVisible(dsIndex);
              })
              .reduce((acc, peak, index) => {
              // Add vertical line for peak
              acc[`peakLine${index}`] = {
                type: 'line',
                xMin: peak.frequency,
                xMax: peak.frequency,
                borderColor: 'rgba(255, 255, 0, 0.8)',
                borderWidth: 2,
                borderDash: [5, 5],
              };
              // Add label for peak
              acc[`peakLabel${index}`] = {
                type: 'label',
                xValue: peak.frequency,
                yValue: peak.magnitude,
                xAdjust: 35,
                backgroundColor: 'rgba(0, 0, 0, 0.8)',
                borderColor: 'rgba(255, 255, 0, 1)',
                borderWidth: 1,
                borderRadius: 4,
                color: 'white',
                content: `${peak.frequency.toFixed(1)} Hz`,
                font: {
                  size: 10
                },
                padding: 4,
                position: 'end'
              };
              return acc;
            }, {} as any)
          : {}
      }
    },
    animation: false,
    elements: {
      line: {
        tension: 0.1
      }
    }
  };
  }, [fftSettings.scaleType, fftSettings.autoFrequencyRange, fftSettings.minFrequency, fftSettings.maxFrequency, fftSettings.peakDetection, allPeaks, visibilityVersion, title]);

  // Resize observer for responsive charts
  useEffect(() => {
    const chart = chartRef.current;
    if (chart) {
      const resizeObserver = new ResizeObserver(() => {
        chart.resize();
      });
      resizeObserver.observe(chart.canvas);
      return () => {
        resizeObserver.disconnect();
      };
    }
  }, [chartRef]);

  if (!fftSettings.enabled) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500">
        <p>FFT Analysis is disabled. Enable it in the FFT Settings.</p>
      </div>
    );
  }

  return (
    <div className="chart-div" style={{ height: '100%' }}>
      <Line ref={chartRef} data={chartData} options={options} />
    </div>
  );
};

export default FFTPlotComponent;