// Use the browser's actual simulator, tracker, field contacts and physics.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import init from '@mujoco/mujoco';
import * as ort from 'onnxruntime-web/wasm';
import {Football} from '../control/football.js';

export async function simulation(options={}){
  const read=k=>gunzipSync(readFileSync(new URL('../dist/'+k+'.bin',import.meta.url)));
  const mj=await init({wasmBinary:read('mujoco')});
  ort.env.wasm.numThreads=1;
  const model=async name=>ort.InferenceSession.create(read(name),{executionProviders:['wasm']});
  const session=await model('tracker'),getup=await model('getup');
  const game=new Football(mj,ort,session,JSON.parse(read('gait')),JSON.parse(read('pitch')),
    read('match').toString(),read('ball').toString(),{mobile:true,getup,...options});
  game.close=async()=>{
    await session.release();await getup.release();
    game.disposeAlternate();game.strikes?.dispose();game.forecast.dispose();game.fk.delete();game.live.delete();game.model.delete();
  };
  return game;
}
