package com.hqbot.android;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Arrays;

/** A second app with its own UID grants temporary access to exactly two fictional photos.
 * No target code, camera, photo library or storage permission is used by this process. */
public final class ShareFixture extends Activity {
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        try {
            String base = "content://" + getPackageName() + ".studio.photos/";
            Uri one = Uri.parse(base + "maple");
            Uri two = Uri.parse(base + (getIntent().getBooleanExtra("missing", false) ? "missing" : "ivy"));
            ClipData clip = ClipData.newRawUri("Gallery", one);
            clip.addItem(new ClipData.Item(two));
            Intent send = new Intent(Intent.ACTION_SEND_MULTIPLE).setType("image/png")
                .setClassName("com.hqbot.android.debug", "com.hqbot.android.MainActivity")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(Intent.EXTRA_TEXT, "https://gallery.example/tour");
            if (!getIntent().getBooleanExtra("clipOnly", false))
                send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, new ArrayList<>(Arrays.asList(one, two)));
            send.setClipData(clip);
            startActivity(send);
        } finally { finish(); }
    }

    public static final class Photos extends ContentProvider {
        @Override public boolean onCreate() { return true; }
        @Override public String getType(Uri uri) { return "image/png"; }
        @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
            MatrixCursor out = new MatrixCursor(new String[]{ OpenableColumns.DISPLAY_NAME });
            out.addRow(new Object[]{ uri.getLastPathSegment() + ".png" });
            return out;
        }
        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            boolean maple = "/maple".equals(uri.getPath());
            if (!"r".equals(mode) || !(maple || "/ivy".equals(uri.getPath()))) throw new FileNotFoundException();
            File file = new File(getContext().getCacheDir(), maple ? "maple.png" : "ivy.png");
            Bitmap sample = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888);
            try (FileOutputStream out = new FileOutputStream(file)) {
                sample.eraseColor(maple ? 0xffa3491c : 0xff236848);
                sample.compress(Bitmap.CompressFormat.PNG, 100, out);
            } catch (java.io.IOException error) { throw new FileNotFoundException(); }
            finally { sample.recycle(); }
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String s, String[] args) { throw new UnsupportedOperationException(); }
        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    }
}
