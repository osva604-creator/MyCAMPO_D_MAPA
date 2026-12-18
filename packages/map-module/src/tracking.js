export function canAcceptTrackPosition(track,expectedTrackId,currentGeneration,expectedGeneration){
 return currentGeneration===expectedGeneration&&track?.id===expectedTrackId&&track.status==='active';
}
