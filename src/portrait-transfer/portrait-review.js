// Optional desktop-only Person plugin. API references: acidbubbles/vam-embody
// e09e364 (EmbodyContext and EyeTargetModule), Rorical/VaMMCP 6ac141b
// (VaMApi.CaptureView), acidbubbles/vam-timeline 54e2942 (AtomPose).
export const reviewPath='Custom/Scripts/Humanoit/PortraitReview.cs'
export const reviewSource=String.raw`using System;
using UnityEngine;
using MVR.FileManagementSecure;

public class PortraitReview : MVRScript
{
    const string Folder = "Saves/PluginData/Humanoit";
    const int Size = 1024;
    JSONStorableString status;

    public override void Init()
    {
        status = new JSONStorableString("Portrait review",
            "Load the clothed Humanoit scene in desktop mode. Wait for skin and lighting to settle. " +
            "Click once to save a private PNG in " + Folder + ". Left to right: front, 45, profile.");
        CreateTextField(status).height = 320f;
        if (containingAtom == null || containingAtom.type != "Person")
        {
            status.val = "Attach to the clothed Person in the exported scene.";
            return;
        }
        CreateButton("Save three views", true).button.onClick.AddListener(Capture);
    }

    string CheckPortrait()
    {
        var person = containingAtom.GetComponentInChildren<DAZCharacterSelector>();
        if (person == null || person.gender != DAZCharacterSelector.Gender.Female ||
            person.morphBank1 == null || person.morphBank1.morphs == null)
            throw new Exception("Female Person not ready.");

        string name = null;
        foreach (DAZMorph m in person.morphBank1.morphs)
        {
            if (m == null || m.isPoseControl || m.disable || m.jsonFloat == null ||
                m.group != "Humanoit" || m.region != "Head" || m.jsonFloat.val == 0f) continue;
            if (name != null || !(Mathf.Abs(m.jsonFloat.val - 1f) < .0001f) ||
                string.IsNullOrEmpty(m.displayName))
                throw new Exception("Set exactly one Humanoit Head morph to 1 and all others to 0.");
            name = m.displayName;
        }
        if (name == null) throw new Exception("No active Humanoit Head morph.");
        var geometry = containingAtom.GetStorableByID("geometry");
        var textures = containingAtom.GetStorableByID("textures");
        if (geometry == null || textures == null) throw new Exception("Missing geometry or textures.");
        var state = geometry.GetJSON(true, true, true);
        if (state["character"].Value != "Female 1")
            throw new Exception("This review expects Female 1.");
        var clothes = state["clothing"].AsArray;
        bool top = false, shorts = false;
        if (clothes != null)
            for (int i = 0; i < clothes.Count; ++i)
            {
                if (!clothes[i]["enabled"].AsBool) continue;
                string id = clothes[i]["id"].Value;
                if (id == "Tank Top") top = true;
                if (id == "Shorts") shorts = true;
            }
        if (!top || !shorts) throw new Exception("Load the exported Tank Top and Shorts scene.");
        var face = textures.GetJSON(true, true, true)["faceDiffuseUrl"].Value;
        var expected = "Custom/Atom/Person/Textures/Humanoit/" + name + "_FaceD.jpg";
        if (string.IsNullOrEmpty(face) || name.Contains("/") || name.Contains("\\") ||
            !string.Equals(face.Replace('\\', '/'), expected, StringComparison.OrdinalIgnoreCase) ||
            !FileManagerSecure.FileExists(expected))
            throw new Exception("Expected the matching installed face texture for " + name + ".");
        return name;
    }

    static Transform Bone(DAZBone[] bones, string id)
    {
        Transform result = null;
        foreach (var bone in bones)
        {
            if (bone.name != id) continue;
            if (result != null) throw new Exception("Multiple bones named " + id);
            result = bone.transform;
        }
        if (result == null) throw new Exception("Missing bone " + id);
        return result;
    }

    byte[] Views(Camera cam)
    {
        var rig = containingAtom.transform.Find("rescale2");
        if (rig == null) throw new Exception("Waiting for the Person rig.");
        var bones = rig.GetComponentsInChildren<DAZBone>();
        Transform head = Bone(bones, "head");
        Vector3 l = Bone(bones, "lEye").position, r = Bone(bones, "rEye").position;
        Vector3 eyes = (l + r) * .5f, up = head.up, forward = head.forward;
        // Refuse unexpected scales or detached eyes instead of widening the crop.
        float ipd = Vector3.Distance(l, r);
        if (!(ipd > .045f && ipd < .085f && Vector3.Distance(eyes, head.position) < .18f))
            throw new Exception("Unexpected eye spacing or head scale.");
        var center = eyes - up * .039f - forward * .060f;
        var oldTarget = cam.targetTexture;
        var oldActive = RenderTexture.active;
        var oldPosition = cam.transform.position;
        var oldRotation = cam.transform.rotation;
        float oldFov = cam.fieldOfView, oldAspect = cam.aspect;
        RenderTexture rt = null;
        Texture2D sheet = null;
        try
        {
            rt = new RenderTexture(Size, Size, 24);
            sheet = new Texture2D(Size * 3, Size, TextureFormat.RGB24, false);
            cam.targetTexture = rt;
            cam.aspect = 1f;
            cam.fieldOfView = 17f;
            // Three renders in a single click callback, no frame advance or pose change.
            for (int i = 0; i < 3; ++i)
            {
                Vector3 axis = Quaternion.AngleAxis(i * 45f, up) * forward;
                cam.transform.position = center + axis * 1.1f;
                cam.transform.rotation = Quaternion.LookRotation(-axis, up);
                cam.Render();
                RenderTexture.active = rt;
                sheet.ReadPixels(new Rect(0, 0, Size, Size), i * Size, 0);
            }
            sheet.Apply();
            return sheet.EncodeToPNG();
        }
        finally
        {
            RenderTexture.active = oldActive;
            if (cam != null)
            {
                cam.targetTexture = oldTarget;
                cam.transform.position = oldPosition;
                cam.transform.rotation = oldRotation;
                cam.fieldOfView = oldFov;
                cam.ResetAspect();
                if (cam.aspect != oldAspect) cam.aspect = oldAspect;
            }
            if (sheet != null) UnityEngine.Object.Destroy(sheet);
            if (rt != null) { rt.Release(); UnityEngine.Object.Destroy(rt); }
        }
    }

    void Capture()
    {
        try
        {
            var sc = SuperController.singleton;
            if (!isActiveAndEnabled || sc == null || sc.isLoading || sc.isOpenVR || sc.isOVR)
                throw new Exception("Use desktop mode after the scene has finished loading.");
            Camera cam = sc.MonitorCenterCamera;
            if (cam == null || cam.orthographic || cam.stereoEnabled)
                throw new Exception("A desktop perspective camera is required.");
            string name = CheckPortrait();
            byte[] png = Views(cam);
            if (png == null || png.Length == 0) throw new Exception("PNG encoding failed.");
            FileManagerSecure.CreateDirectory(Folder);
            string path = Folder + "/Portrait-" + DateTime.UtcNow.Ticks + ".png";
            if (FileManagerSecure.FileExists(path)) throw new Exception("File already exists. Try again.");
            FileManagerSecure.WriteAllBytes(path, png);
            status.val = "Saved " + name + " at 1. Front, 45, profile.\n" + path +
                "\nInspect the jaw and neck. A matching texture path alone cannot verify skin rendering.";
        }
        catch (Exception e) { status.val = "Capture failed. " + e.Message; }
    }
}
`
