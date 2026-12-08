import { createHash } from 'crypto'

export function generateMacAddress(uuid: string) {
  const sha1sum = createHash('sha1')
  sha1sum.update(uuid)
  const s = sha1sum.digest('hex')

  let i = 0
  return 'xx:xx:xx:xx:xx:xx'.replace(/[x]/g, () => s[i++]).toUpperCase()
}

/**
 * Keeps a number inside the range a HomeKit characteristic allows, so HAP does
 * not print an "illegal value" warning for readings slightly outside it.
 */
export function clampToProps(
  props: { minValue?: number; maxValue?: number },
  value: number,
) {
  const { minValue, maxValue } = props
  if (typeof minValue === 'number' && value < minValue) {
    return minValue
  }
  if (typeof maxValue === 'number' && value > maxValue) {
    return maxValue
  }
  return value
}
