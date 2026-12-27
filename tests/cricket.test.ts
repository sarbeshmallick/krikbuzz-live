import { expect, it } from 'vitest'
import { calculate, delivery, formatOvers, runRate } from '../src/server/cricket.js'
import type { Delivery, Outcome } from '../src/shared/feed.js'

const match = { id:'demo', title:'Demo', team_a:'IND', team_b:'AUS', current_innings:1,
  target:null, total_overs:5, cycle_number:2, status:'live' }

it('reports both active batters and the next bowler before their first delivery',()=>{
  const balls:Delivery[]=[]
  const state=()=>calculate(match,balls,balls.length)
  expect(state().score).toMatchObject({striker:'IND 1',nonStriker:'IND 2',currentBowler:'AUS 11'})
  for(const event of ['single','wicket','dot','dot','dot','wide'] as const) {
    balls.push(delivery(match,state(),event))
  }
  expect(state().score).toMatchObject({striker:'IND 3',nonStriker:'IND 1',currentBowler:'AUS 11'})
  balls.push(delivery(match,state(),'dot'))
  expect(state().score).toMatchObject({striker:'IND 1',nonStriker:'IND 3',currentBowler:'AUS 10'})
})

it('counts legal balls, boundaries, dismissals and extras without cycle or innings drift', () => {
  const balls: Delivery[] = []
  const events: Outcome[] = ['wide','noball','six','four','wicket','single','dot','dot','wide']
  for (const e of events) balls.push(delivery(match,calculate(match,balls,balls.length),e))
  expect(balls.map(b => b.legal_ball_count)).toEqual([0,0,1,2,3,4,5,6,6])
  const { score } = calculate(match,[...balls,{...balls[2],cycle_number:1},{...balls[3],innings:2}],9)
  expect(score).toMatchObject({ runs:14, extras:3, wickets:1, overs:'1.0', runRate:14, currentOver:2 })
  expect(score.batterStats[0]).toEqual({ name:'IND 1', runs:10, balls:4, fours:1, sixes:1, out:true })
  expect(score.bowlerStats[0]).toMatchObject({ legalBalls:6, runs:13, wickets:1 })
  expect(formatOvers(13)).toBe('2.1')
  expect(runRate(8,0)).toBe(0)
  expect(runRate(8,13)).toBe(3.69)
})

it('finishes on the tenth wicket, final legal ball or a chase won by a wide', () => {
  const before = calculate(match,[],0)
  const dot = delivery(match,before,'dot')
  const wicket = delivery(match,before,'wicket')
  expect(calculate(match,Array(10).fill(wicket),10).finished).toBe(true)
  expect(calculate(match,Array(30).fill(dot),30).finished).toBe(true)
  const chase = { ...match, current_innings:2, target:1 }
  const wide = delivery(chase,calculate(chase,[],30),'wide')
  expect(calculate(chase,[wide],31).score).toMatchObject({ status:'completed', legalBalls:0, runs:1 })
})
