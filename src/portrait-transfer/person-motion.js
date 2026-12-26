// An optional loose Person plugin. Loading its file is an explicit VaM action.
// Public API references (no SDK binaries or third-party source are included):
// ProjectCanyon/morph-merger@393936d MorphMerger.cs (bank, morph and UI)
// acidbubbles/vam-timeline@54e2942 AtomPlugin.cs and AtomAnimation.Playback.cs
// acidbubbles/vam-embody@e09e364 AutomationModule.cs (headControl and possession)
export const motionPath='Custom/Scripts/Humanoit/PortraitMotion.cs'
export const motionSource=String.raw`using System;
using System.Collections.Generic;
using UnityEngine;

// Add to the female Person after loading the portrait. Buttons and trigger
// actions use identical names. No animation runs on load or on a scene reset.
public class PortraitMotion : MVRScript
{
    JSONStorableString status;
    DAZCharacterSelector person;
    DAZMorphBank bank;
    DAZMorph portrait, blink, left, right, smile, mouth;
    FreeControllerV3 head;
    Quaternion initialRotation, writtenRotation;
    bool turning;
    string mode;
    float elapsed;

    // Capture just the channels used by this action. If another controller
    // takes over a channel, do not overwrite its changes during restoration.
    class Channel
    {
        public JSONStorableFloat param;
        public float initial, written;
        public bool owned;
    }
    Dictionary<DAZMorph, Channel> channels = new Dictionary<DAZMorph, Channel>();

    public override void Init()
    {
        status = new JSONStorableString("Portrait status", "Waiting for Person");
        CreateTextField(status).height = 380f;
        if (containingAtom == null || containingAtom.type != "Person")
        {
            status.val = "Attach this plugin to a female Person.";
            return;
        }
        foreach (string label in new string[] {
            "Scan", "Next Portrait", "Preview 0-50-100", "Blink", "Smile",
            "Open Mouth", "Turn Head", "Play Test", "Stop and Restore" })
        {
            string action = label;
            RegisterAction(new JSONStorableAction(action, () => Run(action)));
            CreateButton(action, true).button.onClick.AddListener(() => Run(action));
        }
        Run("Scan");
    }

    bool CanTurn()
    {
        return head != null && head.control != null && !head.possessed &&
            !head.startedPossess && !head.isGrabbing &&
            head.currentRotationState == FreeControllerV3.RotationState.On;
    }

    DAZMorph Pose(params string[] names)
    {
        foreach (string label in names)
            foreach (DAZMorph m in bank.morphs)
                if (m != null && m.isPoseControl && m.jsonFloat != null &&
                    !m.disable && m.max > 0f && m.displayName == label) return m;
        return null;
    }

    bool Scan(bool next)
    {
        person = containingAtom.GetComponentInChildren<DAZCharacterSelector>();
        if (person == null || person.gender != DAZCharacterSelector.Gender.Female ||
            person.morphBank1 == null || person.morphBank1.morphs == null)
        {
            status.val = "Female Person not ready. Load the character and press Scan.";
            return false;
        }
        bank = person.morphBank1;
        var portraits = new List<DAZMorph>();
        foreach (DAZMorph m in bank.morphs)
            if (m != null && !m.isPoseControl && !m.disable && m.jsonFloat != null &&
                m.group == "Humanoit" && m.region == "Head") portraits.Add(m);
        if (portraits.Count == 0)
        {
            status.val = "No Humanoit head. Check the installed VMI/VMB pair, reload custom morphs, then Scan.";
            return false;
        }
        int index = portraits.IndexOf(portrait);
        if (index < 0)
        {
            index = 0;
            for (int i = 1; i < portraits.Count; ++i)
                if (portraits[i].jsonFloat.val > portraits[index].jsonFloat.val) index = i;
        }
        portrait = portraits[(index + (next ? 1 : 0)) % portraits.Count];
        blink = Pose("Eyes Closed", "Eyes Close", "Eyes Blink");
        left = Pose("Eyes Closed Left", "Eye Closed Left", "Eye Close Left", "Eyes Closed L");
        right = Pose("Eyes Closed Right", "Eye Closed Right", "Eye Close Right", "Eyes Closed R");
        if (left == null || right == null) left = right = null;
        smile = Pose("Smile", "Smile Simple", "Mouth Smile", "Mouth Smile Open");
        mouth = Pose("Mouth Open", "Open Mouth", "Jaw Open");
        head = containingAtom.GetStorableByID("headControl") as FreeControllerV3;
        return true;
    }

    void Report(string message)
    {
        status.val = message + "\nHead: " + portrait.displayName +
            "\nBlink: " + (blink != null ? blink.displayName : left != null ? "L + R" : "unavailable") +
            "\nSmile: " + (smile == null ? "unavailable" : smile.displayName) +
            "\nMouth: " + (mouth == null ? "unavailable" : mouth.displayName) +
            "\nTurn: " + (CanTurn() ? "ready" : "unavailable / in use");
    }

    void Run(string action)
    {
        try
        {
            Restore();
            if (!isActiveAndEnabled || action == "Stop and Restore")
            {
                status.val = "Stopped. Released portrait channels.";
                return;
            }
            if (!Scan(action == "Next Portrait")) return;
            if (action == "Scan" || action == "Next Portrait") { Report("Ready"); return; }
            if ((action == "Blink" && blink == null && left == null) ||
                (action == "Smile" && smile == null) || (action == "Open Mouth" && mouth == null) ||
                (action == "Turn Head" && !CanTurn())) { Report(action + " unavailable"); return; }
            mode = action;
            elapsed = 0f;
            Report("Running: " + mode);
        }
        catch (Exception e) { Restore(); status.val = "Cannot start: " + e.Message; }
    }

    void Drive(DAZMorph morph, float target, float weight)
    {
        if (morph == null) return;
        Channel c;
        if (!channels.TryGetValue(morph, out c))
        {
            if (weight <= 0f) return;
            var p = morph.jsonFloat;
            c = new Channel { param = p, initial = p.val, written = p.val, owned = true };
            channels.Add(morph, c);
        }
        if (!c.owned) return;
        if (Mathf.Abs(c.param.val - c.written) > .0001f) { c.owned = false; return; }
        c.written = Mathf.Lerp(c.initial, Mathf.Clamp(target, morph.min, morph.max), weight);
        c.param.val = c.written;
    }

    static float Pulse(float t, float start, float length)
    {
        float phase = Mathf.Clamp01((t - start) / length);
        return Mathf.SmoothStep(0f, 1f, 1f - Mathf.Abs(2f * phase - 1f));
    }

    void Turn(float t)
    {
        if (t < 0f || t > 2f || !CanTurn()) return;
        if (!turning)
        {
            initialRotation = writtenRotation = head.control.rotation;
            turning = true;
        }
        float yaw = 8f * (Pulse(t, 0f, 1f) - Pulse(t, 1f, 1f));
        writtenRotation = initialRotation * Quaternion.Euler(0f, yaw, 0f);
        head.control.rotation = writtenRotation;
    }

    public void Update()
    {
        if (mode == null) return;
        try
        {
            if (person == null || bank == null || person.morphBank1 != bank ||
                (turning && (!CanTurn() || Quaternion.Angle(writtenRotation, head.control.rotation) > .1f)))
            {
                Restore();
                status.val = "Interrupted. Person or head control changed.";
                return;
            }
            elapsed += Time.deltaTime;
            float t = elapsed;
            bool all = mode == "Play Test";
            float length = all ? 5.5f : mode == "Preview 0-50-100" ? 3f :
                mode == "Turn Head" ? 2f : mode == "Blink" ? .4f : 1.2f;
            if (all) Drive(portrait, 1f, Mathf.SmoothStep(0f, 1f, Mathf.Min(t, length - t) / .4f));
            if (mode == "Preview 0-50-100")
            {
                float value = .5f * (Mathf.SmoothStep(0f, 1f, (t - .65f) / .35f) +
                    Mathf.SmoothStep(0f, 1f, (t - 1.55f) / .35f));
                Drive(portrait, value, Mathf.SmoothStep(0f, 1f, Mathf.Min(t, length - t) / .35f));
            }
            if (all || mode == "Blink")
            {
                float phase = Pulse(t, all ? .5f : 0f, .4f);
                if (blink != null) Drive(blink, 1f, phase);
                else { Drive(left, 1f, phase); Drive(right, 1f, phase); }
            }
            if (all || mode == "Smile") Drive(smile, .35f, Pulse(t, all ? .9f : 0f, 1.2f));
            if (all || mode == "Open Mouth") Drive(mouth, .3f, Pulse(t, all ? 2.1f : 0f, 1.2f));
            if (all || mode == "Turn Head") Turn(t - (all ? 3.3f : 0f));
            if (elapsed >= length) { Restore(); Report("Finished. Unavailable channels skipped."); }
        }
        catch (Exception e) { Restore(); status.val = "Interrupted: " + e.Message; }
    }

    void Restore()
    {
        mode = null;
        foreach (Channel c in channels.Values)
            if (c.owned && c.param != null && Mathf.Abs(c.param.val - c.written) <= .0001f)
                c.param.val = c.initial;
        channels.Clear();
        if (turning && CanTurn() && Quaternion.Angle(writtenRotation, head.control.rotation) <= .1f)
            head.control.rotation = initialRotation;
        turning = false;
    }

    public void OnDisable() { Restore(); }
    public void OnDestroy() { Restore(); }
}
`
