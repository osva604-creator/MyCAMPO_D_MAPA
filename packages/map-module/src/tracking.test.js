import{expect,it}from'vitest';
import{canAcceptTrackPosition}from'./tracking.js';

it('accepts a GPS sample only for its active track and current watcher',()=>{
 const active={id:'track-a',status:'active'};
 expect(canAcceptTrackPosition(active,'track-a',4,4)).toBe(true);
 expect(canAcceptTrackPosition({...active,status:'paused'},'track-a',4,4)).toBe(false);
 expect(canAcceptTrackPosition({...active,status:'finished'},'track-a',4,4)).toBe(false);
 expect(canAcceptTrackPosition(active,'track-b',4,4)).toBe(false);
 expect(canAcceptTrackPosition(active,'track-a',5,4)).toBe(false);
});
