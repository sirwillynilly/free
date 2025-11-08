import { connect } from "livekit-client";

export async function joinLiveKit(token, url) {
  const room = await connect(url, token, { autoSubscribe: true });

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    const audioTrack = stream.getAudioTracks()[0];
    const videoTrack = stream.getVideoTracks()[0];

    if (audioTrack) await room.localParticipant.publishTrack(audioTrack);
    if (videoTrack) await room.localParticipant.publishTrack(videoTrack);

  } catch (err) {
    console.warn("Media capture failed", err);
  }

  return room;
}
