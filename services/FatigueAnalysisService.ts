/**
 * FatigueAnalysisService.ts
 * 
 * Medical-grade scientific fatigue estimation using PERCLOS (Percentage of Eye Closure).
 * PERCLOS is the established gold standard in clinical, ophthalmology, and NHTSA/ISO 
 * driver alertness research for non-invasive digital eye fatigue evaluation.
 * 
 * Methodology:
 * 1. Accumulates eye openness samples (ML Kit left/right average) over a sliding 60-second window.
 * 2. An eye closure event is defined as openness probability < 0.30.
 * 3. PERCLOS = (Total time or samples where eye is closed) / (Total samples in window).
 * 4. Categorizes into Alert, Mild Strain, and High Eye Strain / Drowsy.
 */

export interface PERCLOSResult {
  perclos: number; // 0.0 to 1.0 (e.g. 0.12 = 12% closure)
  fatigueLevel: 'alert' | 'mild_strain' | 'fatigued';
  fatigueScore: number; // 0 (completely alert) to 100 (severe fatigue)
  recommendation: string;
}

class FatigueAnalysisService {
  private static instance: FatigueAnalysisService;
  private opennessHistory: { timestamp: number; openness: number }[] = [];
  private readonly WINDOW_MS = 60 * 1000; // 60-second sliding evaluation window
  private readonly CLOSURE_THRESHOLD = 0.30; // Below 0.30 counts as closed/partially closed

  public static getInstance(): FatigueAnalysisService {
    if (!FatigueAnalysisService.instance) {
      FatigueAnalysisService.instance = new FatigueAnalysisService();
    }
    return FatigueAnalysisService.instance;
  }

  /**
   * Feed a new eye openness sample into the rolling window
   * @param openness Average openness probability from ML Kit (0.0 to 1.0)
   */
  public addSample(openness: number): void {
    const now = Date.now();
    this.opennessHistory.push({ timestamp: now, openness });
    this.pruneOldSamples(now);
  }

  private pruneOldSamples(now: number): void {
    const cutoff = now - this.WINDOW_MS;
    while (this.opennessHistory.length > 0 && this.opennessHistory[0].timestamp < cutoff) {
      this.opennessHistory.shift();
    }
  }

  /**
   * Compute current PERCLOS and fatigue level
   */
  public calculatePERCLOS(): PERCLOSResult {
    const now = Date.now();
    this.pruneOldSamples(now);

    if (this.opennessHistory.length === 0) {
      return {
        perclos: 0,
        fatigueLevel: 'alert',
        fatigueScore: 0,
        recommendation: 'Optimal eye comfort.',
      };
    }

    const closedSamples = this.opennessHistory.filter(
      (s) => s.openness < this.CLOSURE_THRESHOLD
    ).length;

    const perclos = closedSamples / this.opennessHistory.length;
    const roundedPerclos = Math.round(perclos * 1000) / 1000;

    // Convert PERCLOS into a normalized 0-100 fatigue score
    // 0% -> 0 fatigue score; 25% or higher -> 100 fatigue score
    const fatigueScore = Math.min(100, Math.round((perclos / 0.25) * 100));

    let fatigueLevel: 'alert' | 'mild_strain' | 'fatigued' = 'alert';
    let recommendation = 'Eyes look alert and refreshed.';

    if (perclos >= 0.15) {
      fatigueLevel = 'fatigued';
      recommendation = 'High digital eye strain detected! Look 20 feet away for 20 seconds.';
    } else if (perclos >= 0.08) {
      fatigueLevel = 'mild_strain';
      recommendation = 'Mild eye fatigue detected. Remember to blink frequently.';
    }

    return {
      perclos: roundedPerclos,
      fatigueLevel,
      fatigueScore,
      recommendation,
    };
  }

  public reset(): void {
    this.opennessHistory = [];
  }
}

export default FatigueAnalysisService.getInstance();
