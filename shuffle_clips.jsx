// Premiere Pro ExtendScript — Shuffle Clips on Timeline
// Randomizes the order of clips on each video track while preserving
// clip durations and source trims. Handles linked audio when possible.

(function () {
    var ALL_MEDIA = 4;

    function fisherYatesShuffle(arr) {
        for (var i = arr.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var temp = arr[i];
            arr[i] = arr[j];
            arr[j] = temp;
        }
        return arr;
    }

    function isIdenticalOrder(originalNames, shuffled) {
        for (var i = 0; i < originalNames.length; i++) {
            if (originalNames[i] !== shuffled[i].id) return false;
        }
        return true;
    }

    function collectClips(track) {
        var clips = [];
        for (var i = 0; i < track.clips.numItems; i++) {
            var clip = track.clips[i];
            if (clip && clip.projectItem) {
                clips.push(clip);
            }
        }
        return clips;
    }

    function collectLinkedAudio(videoClip, seq) {
        var linked = [];
        try {
            if (videoClip.getLinkedItems) {
                var items = videoClip.getLinkedItems();
                if (items && items.numItems) {
                    for (var i = 0; i < items.numItems; i++) {
                        linked.push(items[i]);
                    }
                }
                return linked;
            }
        } catch (e) {}

        var nodeId = videoClip.projectItem.nodeId;
        var vStart = videoClip.start.ticks;
        for (var t = 0; t < seq.audioTracks.numTracks; t++) {
            var aTrack = seq.audioTracks[t];
            for (var c = 0; c < aTrack.clips.numItems; c++) {
                var aClip = aTrack.clips[c];
                if (aClip && aClip.projectItem &&
                    aClip.projectItem.nodeId === nodeId &&
                    aClip.start.ticks === vStart) {
                    linked.push(aClip);
                }
            }
        }
        return linked;
    }

    function saveProjectItemTrims(pi) {
        var saved = { hasIn: false, hasOut: false, inVal: 0, outVal: 0 };
        try {
            var inp = pi.getInPoint();
            if (inp !== null && inp !== undefined) {
                saved.hasIn = true;
                saved.inVal = (inp.seconds !== undefined) ? inp.seconds : inp;
            }
        } catch (e) {}
        try {
            var outp = pi.getOutPoint();
            if (outp !== null && outp !== undefined) {
                saved.hasOut = true;
                saved.outVal = (outp.seconds !== undefined) ? outp.seconds : outp;
            }
        } catch (e) {}
        return saved;
    }

    function restoreProjectItemTrims(pi, saved) {
        try {
            if (saved.hasIn) {
                pi.setInPoint(saved.inVal, ALL_MEDIA);
            } else if (pi.clearInPoint) {
                pi.clearInPoint(ALL_MEDIA);
            }
            if (saved.hasOut) {
                pi.setOutPoint(saved.outVal, ALL_MEDIA);
            } else if (pi.clearOutPoint) {
                pi.clearOutPoint(ALL_MEDIA);
            }
        } catch (e) {}
    }

    // --- Main ---

    var seq = app.project.activeSequence;
    if (!seq) {
        alert("No active sequence. Please open a sequence first.");
        return;
    }

    var numVideoTracks = seq.videoTracks.numTracks;
    if (numVideoTracks === 0) {
        alert("The active sequence has no video tracks.");
        return;
    }

    var proceed = confirm(
        "Shuffle Clips\n\n" +
        "This will randomize clip order on all unlocked video tracks.\n\n" +
        "Caveats:\n" +
        "- Transitions between clips will be removed.\n" +
        "- Audio sync may be affected.\n" +
        "- Gaps between clips will be collapsed.\n\n" +
        "Work on a COPY of your project.\n\n" +
        "Continue?"
    );
    if (!proceed) return;

    var totalShuffled = 0;
    var tracksProcessed = 0;
    var audioHandled = false;

    for (var t = 0; t < numVideoTracks; t++) {
        var track = seq.videoTracks[t];

        try {
            if (track.isLocked && track.isLocked()) continue;
        } catch (e) {}

        var clips = collectClips(track);
        if (clips.length <= 1) continue;

        var clipData = [];
        var originalOrder = [];
        var audioData = [];

        for (var i = 0; i < clips.length; i++) {
            var clip = clips[i];
            var id = clip.projectItem.nodeId + "_" + clip.inPoint.ticks + "_" + clip.outPoint.ticks;

            clipData.push({
                projectItem: clip.projectItem,
                inPointSec:  clip.inPoint.seconds,
                outPointSec: clip.outPoint.seconds,
                durationSec: clip.end.seconds - clip.start.seconds,
                name:        clip.name || clip.projectItem.name,
                id:          id
            });
            originalOrder.push(id);

            var linked = collectLinkedAudio(clip, seq);
            var audioEntries = [];
            for (var a = 0; a < linked.length; a++) {
                var aClip = linked[a];
                audioEntries.push({
                    trackIndex:  -1,
                    projectItem: aClip.projectItem,
                    inPointSec:  aClip.inPoint.seconds,
                    outPointSec: aClip.outPoint.seconds,
                    durationSec: aClip.end.seconds - aClip.start.seconds,
                    clipRef:     aClip
                });
                for (var at = 0; at < seq.audioTracks.numTracks; at++) {
                    for (var ac = 0; ac < seq.audioTracks[at].clips.numItems; ac++) {
                        if (seq.audioTracks[at].clips[ac] === aClip) {
                            audioEntries[audioEntries.length - 1].trackIndex = at;
                            break;
                        }
                    }
                    if (audioEntries[audioEntries.length - 1].trackIndex >= 0) break;
                }
            }
            audioData.push(audioEntries);
            if (audioEntries.length > 0) audioHandled = true;
        }

        var anchorTimeSec = clips[0].start.seconds;

        // Remove linked audio first (reverse order per track)
        for (var i = audioData.length - 1; i >= 0; i--) {
            for (var a = audioData[i].length - 1; a >= 0; a--) {
                try {
                    audioData[i][a].clipRef.remove(false, false);
                } catch (e) {}
            }
        }

        // Remove video clips in reverse order
        for (var i = clips.length - 1; i >= 0; i--) {
            clips[i].remove(false, false);
        }

        // Shuffle with re-roll if identical
        var attempts = 0;
        do {
            fisherYatesShuffle(clipData);
            // Shuffle audioData in the same way — they were paired by index,
            // so we need to track the mapping. We stored them together, so
            // rebuild the mapping after shuffle using the id.
            attempts++;
        } while (isIdenticalOrder(originalOrder, clipData) && attempts < 10);

        // Build a lookup from id to audioData
        var audioMap = {};
        for (var i = 0; i < originalOrder.length; i++) {
            audioMap[originalOrder[i]] = audioData[i];
        }

        // Re-insert video clips in shuffled order
        var insertPos = anchorTimeSec;
        for (var i = 0; i < clipData.length; i++) {
            var entry = clipData[i];
            var pi = entry.projectItem;

            var saved = saveProjectItemTrims(pi);

            pi.setInPoint(entry.inPointSec, ALL_MEDIA);
            pi.setOutPoint(entry.outPointSec, ALL_MEDIA);

            track.insertClip(pi, insertPos);

            // Re-insert linked audio at the same position
            var linkedAudio = audioMap[entry.id];
            if (linkedAudio) {
                for (var a = 0; a < linkedAudio.length; a++) {
                    var ae = linkedAudio[a];
                    if (ae.trackIndex >= 0 && ae.trackIndex < seq.audioTracks.numTracks) {
                        var aPi = ae.projectItem;
                        var aSaved = saveProjectItemTrims(aPi);

                        aPi.setInPoint(ae.inPointSec, ALL_MEDIA);
                        aPi.setOutPoint(ae.outPointSec, ALL_MEDIA);

                        seq.audioTracks[ae.trackIndex].insertClip(aPi, insertPos);

                        restoreProjectItemTrims(aPi, aSaved);
                    }
                }
            }

            insertPos += entry.durationSec;

            restoreProjectItemTrims(pi, saved);
        }

        totalShuffled += clipData.length;
        tracksProcessed++;
    }

    var audioMsg = audioHandled
        ? "Linked audio was repositioned to match."
        : "Audio tracks were not modified — check sync manually.";

    alert(
        "Shuffle complete!\n\n" +
        totalShuffled + " clip(s) shuffled across " + tracksProcessed + " track(s).\n\n" +
        audioMsg
    );
})();
