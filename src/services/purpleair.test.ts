import { describe, expect, it } from 'vitest'
import { applyEpaCorrection, channelsAgree } from './purpleair'

describe('applyEpaCorrection', () => {
  it('uses the low-range equation below 30 ug/m3', () => {
    // 0.524*20 - 0.0862*50 + 5.75 = 11.92
    expect(applyEpaCorrection(20, 50)).toBeCloseTo(11.92, 2)
  })

  it('uses the mid-range equation between 50 and 210', () => {
    // 0.786*100 - 0.0862*50 + 5.75 = 80.04
    expect(applyEpaCorrection(100, 50)).toBeCloseTo(80.04, 2)
  })

  it('uses the high-range equation at 260 and above', () => {
    // 2.966 + 0.69*400 + 8.84e-4*400^2 = 420.406
    expect(applyEpaCorrection(400, 50)).toBeCloseTo(420.406, 2)
  })

  it('reads higher than the old single equation in heavy smoke', () => {
    const oldFormula = (x: number, rh: number) => 0.52 * x - 0.086 * rh + 5.75
    expect(applyEpaCorrection(150, 40)).toBeGreaterThan(oldFormula(150, 40))
    expect(applyEpaCorrection(400, 40)).toBeGreaterThan(oldFormula(400, 40))
  })

  it('has no jumps at the segment boundaries', () => {
    for (const edge of [30, 50, 210, 260]) {
      const below = applyEpaCorrection(edge - 0.001, 50)
      const above = applyEpaCorrection(edge + 0.001, 50)
      expect(Math.abs(above - below)).toBeLessThan(0.05)
    }
  })

  it('never returns a negative concentration', () => {
    expect(applyEpaCorrection(0, 100)).toBe(0)
    expect(applyEpaCorrection(-5, 50)).toBeGreaterThanOrEqual(0)
  })
})

describe('channelsAgree', () => {
  it('keeps readings when channels are close', () => {
    expect(channelsAgree(12, 13)).toBe(true)
  })

  it('drops readings when one channel is far off', () => {
    // diff 40 (> 5) and 40 / 30 = 133% of the mean (> 70%)
    expect(channelsAgree(10, 50)).toBe(false)
  })

  it('keeps small absolute gaps even if the percentage is large', () => {
    // diff 3 is under 5 ug/m3, so it's normal noise at low levels
    expect(channelsAgree(1, 4)).toBe(true)
  })

  it('keeps large absolute gaps when the percentage is small', () => {
    // diff 20 but only 10% of the mean in heavy smoke
    expect(channelsAgree(190, 210)).toBe(true)
  })

  it('keeps sensors that report only one channel', () => {
    expect(channelsAgree(NaN, 25)).toBe(true)
    expect(channelsAgree(25, NaN)).toBe(true)
  })
})
