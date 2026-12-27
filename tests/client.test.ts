import { expect, it } from 'vitest'
import { nextOpen } from '../client/src/Fans.js'
import type { Prediction } from '../src/shared/fans.js'

it('offers the first unpicked open over and switches to the next innings when needed',()=>{
  const score={status:'live',innings:1,legalBalls:0}
  const chosen:Prediction={id:'a',cycleNumber:1,innings:1,over:2,bucket:'0-5',
    status:'pending',actualRuns:null,points:0}
  expect(nextOpen(score,5,[])).toEqual({innings:1,over:1})
  score.legalBalls=1
  expect(nextOpen(score,5,[chosen])).toEqual({innings:1,over:3})
  score.legalBalls=6
  expect(nextOpen(score,5,[])).toEqual({innings:1,over:2})
  score.legalBalls=25
  expect(nextOpen(score,5,[])).toEqual({innings:2,over:1})
  expect(nextOpen({...score,innings:2},5,[])).toBeUndefined()
  expect(nextOpen({...score,status:'completed'},5,[])).toBeUndefined()
})
