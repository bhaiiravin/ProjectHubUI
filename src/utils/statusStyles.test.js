import assert from 'node:assert/strict'
import test from 'node:test'
import { deploymentStatusClass, performanceDirection, ratingStatus } from './statusStyles.js'

test('deployment and employee rating visual classifications are stable', () => {
  assert.equal(deploymentStatusClass('Failed'), 'is-failed')
  assert.equal(deploymentStatusClass('Successful'), 'is-success')
  assert.equal(deploymentStatusClass('In Progress'), 'is-progress')
  assert.equal(deploymentStatusClass('Scheduled'), 'is-scheduled')
  assert.deepEqual(ratingStatus(1), { key: 'critical', label: 'Critical' })
  assert.deepEqual(ratingStatus(2.5), { key: 'needs-improvement', label: 'Needs Improvement' })
  assert.deepEqual(ratingStatus(3.5), { key: 'satisfactory', label: 'Satisfactory' })
  assert.deepEqual(ratingStatus(4), { key: 'good', label: 'Good' })
})

test('performance direction uses the recent rating history, not just the latest score', () => {
  assert.deepEqual(performanceDirection([1, 1.5]), { key: 'improving', label: 'Improving' })
  assert.deepEqual(performanceDirection([4, 3.5]), { key: 'declining', label: 'Declining' })
  assert.deepEqual(performanceDirection([2.2, 1.8]), { key: 'needs-attention', label: 'Needs Attention' })
  assert.deepEqual(performanceDirection([3, 3.05]), { key: 'stable', label: 'Stable' })
})
