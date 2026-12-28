param(
    [string]$Locale,
    [string]$Wave
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech

# A single recognition session keeps all timestamps relative to the input file.
Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @'
using System;
using System.Globalization;
using System.Collections.Generic;
using System.Speech.Recognition;
using System.Threading;

public static class LocalDictation {
    public static List<object> Read(string language, string path) {
        var segments = new List<object>();
        using (var engine = new SpeechRecognitionEngine(CultureInfo.GetCultureInfo(language)))
        using (var done = new ManualResetEvent(false)) {
            Exception failure = null;
            engine.LoadGrammar(new DictationGrammar());
            engine.SetInputToWaveFile(path);
            engine.SpeechRecognized += (sender, e) => {
                var audio = e.Result.Audio;
                double start = audio.AudioPosition.TotalSeconds;
                segments.Add(new {start, end = start + audio.Duration.TotalSeconds, text = e.Result.Text});
            };
            engine.RecognizeCompleted += (sender, e) => {
                failure = e.Error;
                done.Set();
            };
            engine.RecognizeAsync(RecognizeMode.Multiple);
            done.WaitOne();
            if (failure != null) throw failure;
        }
        return segments;
    }
}
'@
ConvertTo-Json -InputObject ([LocalDictation]::Read($Locale, $Wave)) -Compress
