package com.aiscript.config;

import com.aiscript.framework.storage.StorageProperties;
import java.nio.file.Path;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Serves locally stored development assets through the public /uploads URL. */
@Configuration
public class LocalStorageWebConfig implements WebMvcConfigurer {
    private final StorageProperties storageProperties;

    public LocalStorageWebConfig(StorageProperties storageProperties) {
        this.storageProperties = storageProperties;
    }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        if (!"local".equalsIgnoreCase(storageProperties.getProvider())) return;
        String location = Path.of(storageProperties.getLocalPath()).toAbsolutePath().normalize().toUri().toString();
        registry.addResourceHandler("/uploads/**").addResourceLocations(location);
    }
}
