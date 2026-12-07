import unreal
subsys = unreal.get_editor_subsystem(unreal.MoviePipelineQueueSubsystem)
queue = subsys.get_queue()
for j in list(queue.get_jobs()): queue.delete_job(j)
MAP = '/Game/IronWolf/Maps/Trailer'
shots = SHOTS_TO_RENDER if 'SHOTS_TO_RENDER' in globals() else ['S1_Legion', 'S2_Hero', 'S3_Squad', 'S4_Warlord']
res = RES if 'RES' in globals() else (1920, 1080)
for s in shots:
    job = queue.allocate_new_job(unreal.MoviePipelineExecutorJob)
    job.job_name = s
    job.sequence = unreal.SoftObjectPath('/Game/IronWolf/Cine/%s.%s' % (s, s))
    job.map = unreal.SoftObjectPath(MAP + '.Trailer')
    cfg = job.get_configuration()
    out = cfg.find_or_add_setting_by_class(unreal.MoviePipelineOutputSetting)
    out.output_directory = unreal.DirectoryPath('C:/Crazy Games 2a/tools/ue/render/' + s)
    out.output_resolution = unreal.IntPoint(res[0], res[1])
    out.file_name_format = '{frame_number}'
    out.zero_pad_frame_numbers = 5
    cfg.find_or_add_setting_by_class(unreal.MoviePipelineDeferredPassBase)
    cfg.find_or_add_setting_by_class(unreal.MoviePipelineImageSequenceOutput_JPG)
    aa = cfg.find_or_add_setting_by_class(unreal.MoviePipelineAntiAliasingSetting)
    aa.spatial_sample_count = 1
    aa.temporal_sample_count = 2
    aa.override_anti_aliasing = True
    aa.anti_aliasing_method = unreal.AntiAliasingMethod.AAM_TEMPORAL_AA
    aa.render_warm_up_count = 32
    aa.engine_warm_up_count = 32
executor = unreal.MoviePipelinePIEExecutor()
subsys.render_queue_with_executor_instance(executor)
open('C:/Crazy Games 2a/tools/ue/out.txt', 'w').write('render started %d jobs' % len(shots))
