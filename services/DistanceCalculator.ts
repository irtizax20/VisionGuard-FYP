/**
 * DistanceCalculator.ts
 * 
 * Provides stable, filtered eye-to-screen distance measurements using
 * Interpupillary Distance (IPD) geometric principles.
 * 
 * Key FYP Academic Innovations:
 * 1. Rolling Median Filter over 5 frames (replaces jittery single-frame estimates).
 * 2. Dynamic IPD reference by age cohort (63mm adult, 55mm child).
 * 3. Confidence scoring based on standard deviation across the rolling window.
 * 4. Physiological bounding: rejects < 10cm (impossible reading) or > 150cm.
 */

export interface EyePoint {
  x: number;
  y: number;
}

export interface DistanceInput {
  leftEye: EyePoint;
  rightEye: EyePoint;
}

export interface DistanceResult {
  distanceCm: number;
  confidence: number;
  isTooClose: boolean;
  rawDistanceCm: number;
}

export class DistanceCalculator {
  // Adult average IPD = 63mm (6.3cm); Child average IPD = 55mm (5.5cm)
  private ipdCm: number = 6.3;
  private history: number[] = [];
  private readonly windowSize: number = 5;
  // A 35 cm viewing distance is the comfortable target for phone screens.
  // Readings closer than this are flagged as an eye-strain risk.
  private readonly thresholdCm: number = 35.0;

  /**
   * Set user age to dynamically calibrate interpupillary reference distance.
   */
  public setUserAge(age: number): void {
    if (age < 16) {
      this.ipdCm = 5.5; // Pediatric IPD average
    } else {
      this.ipdCm = 6.3; // Adult standard IPD
    }
  }

  /**
   * Calculate distance using eye landmarks and camera parameters.
   * Standard pinhole model: Distance = (Real IPD * Focal Length) / Pixel Distance
   */
  public measure(
    input: DistanceInput,
    focalLengthPx: number = 700
  ): DistanceResult {
    const dx = input.rightEye.x - input.leftEye.x;
    const dy = input.rightEye.y - input.leftEye.y;
    const pixelDistance = Math.sqrt(dx * dx + dy * dy);

    // Sanity check for detection errors
    if (pixelDistance <= 0) {
      return {
        distanceCm: this.getMedian() || 35,
        confidence: 0,
        isTooClose: false,
        rawDistanceCm: 0,
      };
    }

    const rawDistanceCm = (this.ipdCm * focalLengthPx) / pixelDistance;

    // Filter out physiological noise (< 10cm or > 150cm)
    if (rawDistanceCm >= 10 && rawDistanceCm <= 150) {
      this.history.push(rawDistanceCm);
      if (this.history.length > this.windowSize) {
        this.history.shift();
      }
    }

    const filteredDistance = this.getMedian() || rawDistanceCm;
    const confidence = this.computeConfidence();
    const isTooClose = filteredDistance < this.thresholdCm;

    return {
      distanceCm: Math.round(filteredDistance * 10) / 10,
      confidence,
      isTooClose,
      rawDistanceCm: Math.round(rawDistanceCm * 10) / 10,
    };
  }

  private getMedian(): number {
    if (this.history.length === 0) return 0;
    const sorted = [...this.history].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  private computeConfidence(): number {
    if (this.history.length < 3) return 0.5;
    const mean = this.history.reduce((a, b) => a + b, 0) / this.history.length;
    const variance =
      this.history.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
      this.history.length;
    const stdDev = Math.sqrt(variance);

    // High std dev (> 5cm jitter) lowers confidence score
    const conf = 1.0 - Math.min(1.0, stdDev / 10.0);
    return Math.round(conf * 100) / 100;
  }

  public reset(): void {
    this.history = [];
  }
}

export default new DistanceCalculator();
