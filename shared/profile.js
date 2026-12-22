/* CodeTantra Reports: one college profile for every tool, kept in this browser only.
   <script src="RELATIVE/shared/profile.js"></script>  (in <head>, before the tool's own script)

   The profile is the cover page's identity (localStorage 'ctr.cover.id'), so the cover and the tools share it:
     collegeName, collegeSub, collegeLogo (an image data URL), preparedBy
   CTProfile.get()            a copy of the profile
   CTProfile.set({k: v})      change some fields ('' or null removes one); saves and tells listeners
   CTProfile.replace(p)       save a whole profile (used by the cover drawer)
   CTProfile.on(fn)           fn(profile) whenever it changes, on this page or in another tab
   Typing a college name into any tool fills it in for the others next time they open. */
(function () {
  'use strict';
  var KEY = 'ctr.cover.id';
  var FIELDS = ['collegeName', 'collegeSub', 'collegeLogo', 'preparedBy'];
  function read() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }
  function write(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); return true; } catch (e) { return false; } }
  function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }

  // Once: bring in what the tools remembered on their own before there was one profile.
  (function carryOver() {
    var p = read();
    if (p.carried) return;
    if (!p.collegeName) {
      var n = get('ctr.single.college') || get('ctr.group.org') || get('ctr.course.org');
      if (n) p.collegeName = n;
    }
    if (!p.preparedBy) {
      var b = get('ctr.single.preparedBy') || get('ctr.group.by') || get('ctr.section.org');
      if (b) p.preparedBy = b;
    }
    if (!p.collegeLogo) {
      var l = get('ctr.course.logo');
      if (!l) { try { var o = JSON.parse(get('ctr.group.logo') || 'null'); if (o && o.url) l = o.url; } catch (e) { /* not a logo */ } }
      if (l) p.collegeLogo = l;
    }
    p.carried = 1;
    write(p);
  })();

  var fns = [];
  function emit() { var p = read(); fns.forEach(function (f) { try { f(p); } catch (e) { /* a listener failed: others still run */ } }); }
  window.addEventListener('storage', function (e) { if (e.key === KEY) emit(); });

  window.CTProfile = {
    get: read,
    set: function (patch) {
      var p = read(), changed = false;
      FIELDS.forEach(function (k) {
        if (!(k in patch)) return;
        var v = patch[k] == null ? '' : String(patch[k]);
        if ((p[k] || '') === v) return;
        if (v === '') delete p[k]; else p[k] = v;
        changed = true;
      });
      if (!changed) return true;
      var ok = write(p);
      emit();
      return ok;
    },
    replace: function (p) { var ok = write(p); emit(); return ok; },
    on: function (fn) { fns.push(fn); }
  };
})();
