package com.nawatpim.standin;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

/** Puts videos and photos into the phone's gallery and shares them: in a WebView a download goes nowhere, and there is no navigator.share. */
@CapacitorPlugin(name = "Gallery")
public class Gallery extends Plugin {

    private Uri uri;
    private String type;
    private OutputStream out;

    /** {name, type} Begins a file. */
    @PluginMethod
    public void open(PluginCall call) {
        drop();
        type = call.getString("type", "");
        boolean video = type.startsWith("video/");
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, call.getString("name"));
        v.put(MediaStore.MediaColumns.MIME_TYPE, type);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, video ? "Movies/StandIn" : "Pictures/StandIn");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1); // nobody sees it before it is whole
        try {
            uri = files().insert(video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            out = files().openOutputStream(uri);
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    /** {data: base64} The next piece: a whole video would not fit through the bridge. */
    @PluginMethod
    public void write(PluginCall call) {
        try {
            out.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
            call.resolve();
        } catch (Exception e) {
            fail(call, e);
        }
    }

    /** {share} Ends the file, and offers it to other apps if asked to. */
    @PluginMethod
    public void done(PluginCall call) {
        try {
            out.close();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            files().update(uri, v, null, null);
        } catch (Exception e) {
            fail(call, e);
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        out = null;
        uri = null;
        getActivity().runOnUiThread(() -> {
            Toast.makeText(getContext(), "อยู่ในแกลเลอรี อัลบั้ม StandIn", Toast.LENGTH_LONG).show();
            if (call.getBoolean("share", false)) getActivity().startActivity(Intent.createChooser(send, null));
            call.resolve();
        });
    }

    private ContentResolver files() {
        return getContext().getContentResolver();
    }

    private void fail(PluginCall call, Exception e) {
        drop();
        call.reject(String.valueOf(e.getMessage()), e);
    }

    /** Removes a half-written file. */
    private void drop() {
        try {
            if (out != null) out.close();
        } catch (IOException e) {
            // it is thrown away anyway
        }
        if (uri != null) files().delete(uri, null, null);
        out = null;
        uri = null;
    }
}
