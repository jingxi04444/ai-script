package com.aiscript.modules.system.service;

import com.aiscript.common.api.PageResult;
import com.aiscript.modules.asset.vo.FileUploadVO;
import java.io.IOException;
import org.springframework.web.multipart.MultipartFile;
import com.aiscript.modules.system.dto.CreativeResourceQueryDTO;
import com.aiscript.modules.system.dto.CreativeResourceSaveDTO;
import com.aiscript.modules.system.vo.CreativeResourceVO;

public interface CreativeResourceService {
    PageResult<CreativeResourceVO> publishedPage(CreativeResourceQueryDTO query);
    CreativeResourceVO publishedDetail(Long id);
    PageResult<CreativeResourceVO> adminPage(CreativeResourceQueryDTO query);
    CreativeResourceVO save(Long id, CreativeResourceSaveDTO dto);
    FileUploadVO uploadOutfitImage(MultipartFile file) throws IOException;
    void delete(Long id);
}
