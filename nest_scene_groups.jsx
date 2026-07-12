// Premiere Pro ExtendScript — Nest Scene-Detection Splits
// Groups adjacent clips from the same source (e.g. Scene Edit Detection splits)
// and nests each group into its own sub-sequence.

(function () {
    var TICKS_PER_SECOND = 254016000000;
    var FRAME_TOLERANCE = 2;
    var ALL_MEDIA = 4;

    function ticksToNumber(t) {
        return parseFloat(t.toString());
    }

    function ticksClose(a, b, fps) {
        var frameTicks = TICKS_PER_SECOND / fps;
        return Math.abs(ticksToNumber(a) - ticksToNumber(b)) <= FRAME_TOLERANCE * frameTicks;
    }

    function getSequenceFPS(seq) {
        var settings = seq.getSettings();
        if (settings && settings.videoFrameRate) {
            var rate = settings.videoFrameRate;
            if (rate.seconds && rate.seconds > 0) {
                return 1.0 / rate.seconds;
            }
        }
        return 25.0;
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

    function buildGroups(clips, fps) {
        if (clips.length === 0) return [];

        var groups = [];
        var currentGroup = [clips[0]];

        for (var i = 1; i < clips.length; i++) {
            var prev = currentGroup[currentGroup.length - 1];
            var curr = clips[i];

            var sameSource = (prev.projectItem.nodeId === curr.projectItem.nodeId);
            var timelineAdj = ticksClose(prev.end.ticks, curr.start.ticks, fps);
            var sourceContig = ticksClose(prev.outPoint.ticks, curr.inPoint.ticks, fps);

            if (sameSource && timelineAdj && sourceContig) {
                currentGroup.push(curr);
            } else {
                groups.push(currentGroup);
                currentGroup = [curr];
            }
        }
        groups.push(currentGroup);
        return groups;
    }

    function nestGroup(originalSeq, track, clipGroup, nestIndex) {
        var groupStart = clipGroup[0].start.seconds;
        var nestName = "Nest_" + nestIndex + "_" + clipGroup[0].projectItem.name;

        var savedTrims = [];
        for (var i = 0; i < clipGroup.length; i++) {
            savedTrims.push({
                clipInPoint: clipGroup[i].inPoint.seconds,
                clipOutPoint: clipGroup[i].outPoint.seconds,
                clipDuration: clipGroup[i].end.seconds - clipGroup[i].start.seconds
            });
        }

        var nestSeq = app.project.createNewSequence(nestName);

        try {
            var origSettings = originalSeq.getSettings();
            if (origSettings && nestSeq.setSettings) {
                nestSeq.setSettings(origSettings);
            }
        } catch (e) {}

        var insertPos = 0.0;
        var nestTrack = nestSeq.videoTracks[0];

        for (var i = 0; i < clipGroup.length; i++) {
            var clip = clipGroup[i];
            var pi = clip.projectItem;

            var origIn = null;
            var origOut = null;
            try {
                origIn = pi.getInPoint ? pi.getInPoint() : null;
                origOut = pi.getOutPoint ? pi.getOutPoint() : null;
            } catch (e) {}

            pi.setInPoint(savedTrims[i].clipInPoint, ALL_MEDIA);
            pi.setOutPoint(savedTrims[i].clipOutPoint, ALL_MEDIA);

            nestTrack.insertClip(pi, insertPos);
            insertPos += savedTrims[i].clipDuration;

            try {
                if (origIn !== null && origIn !== undefined) {
                    pi.setInPoint(origIn.seconds !== undefined ? origIn.seconds : origIn, ALL_MEDIA);
                } else {
                    pi.clearInPoint(ALL_MEDIA);
                }
                if (origOut !== null && origOut !== undefined) {
                    pi.setOutPoint(origOut.seconds !== undefined ? origOut.seconds : origOut, ALL_MEDIA);
                } else {
                    pi.clearOutPoint(ALL_MEDIA);
                }
            } catch (e) {
                try {
                    pi.setInPoint(0, ALL_MEDIA);
                    pi.setOutPoint(pi.getMediaPath ? 9999 : 9999, ALL_MEDIA);
                } catch (e2) {}
            }
        }

        app.project.activeSequence = originalSeq;

        for (var i = clipGroup.length - 1; i >= 0; i--) {
            clipGroup[i].remove(false, false);
        }

        track.insertClip(nestSeq.projectItem, groupStart);

        return nestName;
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
        "Nest Scene Groups\n\n" +
        "This script will:\n" +
        "1. Detect adjacent clips from the same source (scene splits)\n" +
        "2. Nest each group into its own sub-sequence\n" +
        "3. Replace the original clips with nested sequences\n\n" +
        "This modifies your timeline. Make sure you have saved your project.\n\n" +
        "Continue?"
    );

    if (!proceed) return;

    var fps = getSequenceFPS(seq);
    var totalNests = 0;
    var tracksProcessed = 0;
    var nestCounter = 1;

    for (var t = 0; t < numVideoTracks; t++) {
        var track = seq.videoTracks[t];
        var clips = collectClips(track);

        if (clips.length === 0) continue;

        var groups = buildGroups(clips, fps);
        tracksProcessed++;

        for (var g = groups.length - 1; g >= 0; g--) {
            nestGroup(seq, track, groups[g], nestCounter);
            nestCounter++;
            totalNests++;
        }

        app.project.activeSequence = seq;
    }

    alert(
        "Nesting complete!\n\n" +
        totalNests + " nest(s) created across " + tracksProcessed + " track(s).\n\n" +
        "Note: Verify that nest sequence settings (resolution, frame rate) " +
        "match your main sequence. Adjust if needed."
    );
})();
