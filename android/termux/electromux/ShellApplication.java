package org.electromux.consumer;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Process;
import android.system.ErrnoException;
import android.system.Os;

import java.util.Arrays;
import org.chromium.base.Log;


import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import org.chromium.base.CommandLine;
import org.electromux.host.HostApplication;

/** Consumer-owned initialization for the small TE2 shell qualification app. */
public final class ShellApplication extends HostApplication {
    private boolean checkedSeed;

    @Override protected void attachBaseContext(Context context) {
        if (!Process.isIsolated()) {
            File home = new File("/data/data/com.termux/files/home");
            File bin = new File("/data/data/com.termux/files/usr/bin");
            try {
                if (Os.getenv("HOME") == null && home.isDirectory() && home.canWrite()
                        && Os.stat(home.getPath()).st_uid == Process.myUid()) {
                    Os.setenv("HOME", home.getPath(), false);
                }
                if (bin.isDirectory() && bin.canExecute()
                        && Os.stat(bin.getPath()).st_uid == Process.myUid()) {
                    String path = Os.getenv("PATH");
                    if (path == null || path.isEmpty()) {
                        Os.setenv("PATH", bin.getPath(), true);
                    } else if (!Arrays.asList(path.split(":", -1)).contains(bin.getPath())) {
                        Os.setenv("PATH", bin.getPath() + ":" + path, true);
                    }
                }
            } catch (ErrnoException error) {
                Log.w("Electromux", "Cannot initialize Termux environment", error);
            }
        }
        super.attachBaseContext(context);
        if (getProcessName().equals(getPackageName())) {
            CommandLine.getInstance().appendSwitchWithValue("electromux-desktop-scheme", "te2-desktop");
        }
    }

    @Override public synchronized void ensureBrowserStarted() {
        if (!checkedSeed) {
            seedPackagedArchive();
            checkedSeed = true;
        }
        super.ensureBrowserStarted();
    }

    private void seedPackagedArchive() {
        final long apkUpdateTime;
        try {
            apkUpdateTime = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException("Cannot identify the installed TE2 APK", e);
        }
        SharedPreferences receipts = getSharedPreferences("te2-packaged-asar", MODE_PRIVATE);
        File directory = new File(getFilesDir(), "node-runtime/resources");
        File target = new File(directory, "app.asar");
        if (target.isFile() && receipts.getLong("apkUpdateTime", -1) == apkUpdateTime) return;
        AtomicFile archive = new AtomicFile(target);
        FileOutputStream output = null;
        try (InputStream input = getAssets().open("app.asar")) {
            output = archive.startWrite();
            byte[] buffer = new byte[32768];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            archive.finishWrite(output);
            output = null;
            if (!receipts.edit().putLong("apkUpdateTime", apkUpdateTime).commit()) {
                Log.w("Electromux", "Cannot persist the TE2 ASAR receipt; will retry at next launch");
            }
        } catch (IOException e) {
            if (output != null) archive.failWrite(output);
            throw new IllegalStateException("Cannot seed the TE2 shell archive", e);
        }
    }
}
